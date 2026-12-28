import {test} from 'node:test';
import assert from 'node:assert/strict';
import {startServer, target, consent} from '../helpers/server.mjs';

const DAY = 86_400_000, ask = {lang: 'tr', targets: [target.openai, target.gemini], strategy: 'parallel', consent: consent('openai', 'gemini')};
const open = async (t, handler) => {
  const clock = {ms: Date.UTC(2026, 5, 1, 12)}, s = await startServer({now: () => clock.ms, ...(handler ? {handler} : {})});
  t.after(() => s.close());
  return {s, clock, c: await s.client('ayse').keys('openai', 'gemini')};
};
const chat = async (c, more = {}) => { const body = {...ask, question: 'Soru ' + Math.random(), ...more}, plan = await c.post('/api/plan', body); return plan.status === 200 ? (await c.post('/api/chat', {...body, planId: plan.body.planId})).body : plan.body; };
const teach = async (c, clock, days = 7, perDay = 2) => { 
  for (let d = 0; d < days; d++, clock.ms += DAY) {
    await c.keys('openai', 'gemini'); // keys without a vault are kept for hours, not days
    for (let i = 0; i < perDay; i++) for (const r of (await chat(c)).results) await c.post('/api/vote', {provider: r.provider, model: r.model, vote: r.provider === 'gemini' ? 1 : -1, receipt: r.receipt});
  }
  await c.keys('openai', 'gemini');
 };

test('RC107: nothing is learned until the user turns it on', async t => {
  const {s, c} = await open(t), out = await chat(c);
  assert.ok(out.results.every(r => r.receipt === null));
  assert.equal((await c.post('/api/vote', {...target.openai, vote: 1})).body.learned, false);
  assert.equal(s.web.store.get('ayse').learning.votes.length, 0);
  assert.equal((await c.post('/api/plan', {...ask, question: 'x', strategy: 'sequential', policy: 'personal-preference'})).body.error, 'learning_disabled');
});
test('RC107: enough votes on several days change only the personal order', async t => {
  const {s, c, clock} = await open(t);
  await c.put('/api/learning', {enabled: true});
  const personal = {...ask, question: 'Merhaba', strategy: 'sequential', policy: 'personal-preference'};
  assert.equal((await c.post('/api/plan', personal)).body.routing.preference.reason, 'not_enough_votes');
  await teach(c, clock);
  const plan = (await c.post('/api/plan', personal)).body;
  assert.deepEqual([plan.routing.preference.reason, plan.routing.order[0].provider, plan.routing.policy], ['clear_preference', 'gemini', 'personal-preference']);
  assert.equal((await c.post('/api/plan', {...personal, task: 'code'})).body.routing.order[0].provider, 'openai', 'another kind of task is not affected');
  assert.equal((await c.post('/api/plan', {...personal, policy: 'given-order'})).body.routing.order[0].provider, 'openai');
  assert.equal((await c.post('/api/plan', {...personal, policy: 'observed-accuracy'})).body.error, 'fresh_evidence_required', 'votes are no evidence');
  const view = (await c.get('/api/learning')).body;
  assert.equal(view.tasks[0].accuracy.length, 0);
  assert.doesNotMatch(JSON.stringify(s.web.store.get('ayse').learning), /Soru/);
  assert.equal((await c.post('/api/plan', {...personal, consent: consent('openai')})).body.error, 'cloud_consent_required');
});
test('RC107: made-up, repeated and foreign votes teach nothing', async t => {
  const {s, c} = await open(t), user = () => s.web.store.get('ayse').learning.votes;
  await c.put('/api/learning', {enabled: true});
  const [r, other] = (await chat(c)).results, vote = {provider: r.provider, model: r.model, vote: 1};
  for (const receipt of [undefined, 'x.general.y', r.receipt.replace('.general.', '.code.'), other.receipt, r.receipt + '.x', {a: 1}]) assert.equal((await c.post('/api/vote', {...vote, receipt})).body.learned, false);
  for (let i = 0; i < 5; i++) await c.post('/api/vote', {...vote, receipt: r.receipt});
  assert.equal(user().length, 1);
  const mehmet = await s.client('mehmet').keys('openai', 'gemini');
  await mehmet.put('/api/learning', {enabled: true});
  await chat(mehmet);
  assert.equal((await mehmet.post('/api/vote', {...vote, receipt: r.receipt})).body.learned, false);
});
test('RC107: reset forgets the votes and makes old answers unusable; off means unused', async t => {
  const {s, c} = await open(t);
  await c.put('/api/learning', {enabled: true});
  const [r] = (await chat(c)).results, vote = {provider: r.provider, model: r.model, vote: 1, receipt: r.receipt};
  assert.equal((await c.post('/api/vote', vote)).body.learned, true);
  assert.equal((await c.delete('/api/learning')).body.reset, true);
  assert.deepEqual([s.web.store.get('ayse').learning.votes, (await c.get('/api/me')).body.votes], [[], {}]);
  assert.equal((await c.post('/api/vote', vote)).body.learned, false);
  assert.equal((await c.put('/api/learning', {enabled: 'yes'})).body.error, 'invalid_settings');
});

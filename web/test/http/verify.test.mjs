import {test} from 'node:test';
import assert from 'node:assert/strict';
import {startServer, reply, target, consent} from '../helpers/server.mjs';

const open = async (t, options = {}, uid = 'ayse') => { const s = await startServer(options); t.after(() => s.close()); return {s, c: options.single ? s.client('x') : await s.client(uid).keys('openai', 'gemini', 'anthropic')}; };
const conflict = {question: 'Başkent neresi?', answers: [{...target.openai, text: "Türkiye'nin başkenti Ankara'dır. 2 + 2 = 5"}, {...target.gemini, text: "Türkiye'nin başkenti İstanbul'dur."}]};
const review = {...conflict, reviewer: target.anthropic, consent: consent('anthropic')};
/** Agrees with every claim it was shown. */
const agree = x => reply(x.provider, JSON.stringify({claims: JSON.parse(x.body.messages.at(-1).content.split('DATA:\n')[1]).claims.map(c => ({id: c.id, verdict: 'supported', reason: 'Bilinen bilgi.'}))}));

test('RC104: the free check contacts nobody, shows the conflict and the recomputed sum', async t => {
  const {s, c} = await open(t), r = await c.post('/api/verify', conflict);
  assert.equal(r.status, 200);
  assert.equal(r.body.totals.verified, 0);
  assert.equal(r.body.totals.refuted, 1);
  assert.equal(r.body.conflicts[0].kinds[0], 'factual');
  assert.equal(r.body.assembled.removed[0].computed, '4');
  assert.equal(s.calls.length, 0);
  for (const bad of [{}, {...conflict, answers: []}, {...conflict, answers: [{provider: 'x', model: 'y', text: 'z'}]}, {...conflict, extra: 1}]) assert.equal((await c.post('/api/verify', bad)).status, 400);
});
test('RC104: a second opinion needs consent and a fresh plan, is billed once and never verifies a claim', async t => {
  const {s, c} = await open(t, {handler: agree}), url = '/api/verify/review';
  assert.equal((await c.post(url + '/plan', {...review, consent: undefined})).body.error, 'cloud_consent_required');
  assert.equal((await c.post(url + '/plan', {...review, localOnly: true})).body.error, 'privacy_local_only_violation');
  assert.equal((await c.post(url + '/plan', {...review, reviewer: target.openai, consent: consent('openai')})).body.error, 'reviewer_provider_not_distinct');
  assert.equal((await c.post(url, review)).body.error, 'plan_invalid');
  const plan = (await c.post(url + '/plan', review)).body;
  assert.ok(plan.estimatedUsd > 0 && plan.cloudCalls === 1);
  assert.equal((await c.post(url, {...review, question: 'başka', planId: plan.planId})).body.error, 'plan_changed');
  assert.equal(s.calls.length, 0);
  const {planId} = (await c.post(url + '/plan', review)).body, done = await c.post(url, {...review, planId});
  assert.equal(done.body.status, 'reviewed');
  assert.ok(done.body.claims.length > 0 && done.body.claims.every(x => x.verdict === 'supported' && x.claimId));
  assert.equal((await c.post(url, {...review, planId})).body.error, 'plan_invalid');
  assert.equal(s.calls.length, 1);
  assert.ok(!JSON.stringify(s.calls[0].body).includes('2 + 2 = 5'), 'a settled claim is not sent');
  const me = (await c.get('/api/me')).body;
  assert.equal(me.usageToday.calls, 1);
  assert.ok(Math.abs(me.spentTodayUsd - done.body.cost.observedUsd) < 1e-12);
});
test('RC104: nothing open means no paid call; the daily limit also covers reviews', async t => {
  const {s, c} = await open(t), sum = {question: '2+2 kaç?', answers: [{...target.openai, text: '2+2 = 4'}]};
  assert.deepEqual([(await c.post('/api/verify', sum)).body.review, (await c.post('/api/verify/review/plan', {...sum, reviewer: target.anthropic, consent: consent('anthropic')})).body.error], ['not_needed', 'claim_review_not_needed']);
  await c.put('/api/settings', {budget: {perRequestUsd: null, dailyUsd: 0}});
  assert.equal((await c.post('/api/verify/review/plan', review)).body.error, 'daily_budget_exceeded');
  assert.equal(s.calls.length, 0);
});
test('RC104: code runs only where the operator allows it and after approval', async t => {
  const many = await open(t), body = {source: 'function add(a, b) { return a + b; }', name: 'add', cases: [{args: [1, 2], expected: 3}, {args: [1, 1], expected: 3}], approved: true, acceptNetwork: true};
  assert.equal((await many.c.post('/api/verify/code', body)).body.error, 'code_run_disabled');
  const {c} = await open(t, {single: true}), run = x => c.post('/api/verify/code', {...body, ...x});
  assert.equal((await run({approved: 'yes'})).body.error, 'execution_authorization_required');
  assert.equal((await run({name: 'a;b'})).body.error, 'invalid_isolated_test');
  const {network} = (await c.get('/api/me')).body.codeRun;
  if (network !== 'denied') assert.equal((await run({acceptNetwork: false})).body.error, 'isolation_insufficient_network_unrestricted');
  const out = (await run({})).body;
  assert.deepEqual([out.status, out.passed, out.cases.map(x => x.status)], ['failed', 1, ['passed', 'failed']]);
  const hostile = (await run({source: "import {writeFileSync} from 'node:fs'; export function add() { writeFileSync('/tmp/sumai-pwned', 'x'); }"})).body;
  assert.deepEqual(hostile.cases.map(x => x.error), ['permission_denied', 'permission_denied']);
  assert.equal((await run({source: 'function add() { for (;;); }', cases: [{args: [], expected: 1}]})).body.status, 'timeout');
});

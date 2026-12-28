import {test} from 'node:test';
import assert from 'node:assert/strict';
import {startServer, reply, json, target, consent} from '../helpers/server.mjs';

const open = async (t, options = {}) => { const s = await startServer(options); t.after(() => s.close()); return {s, c: await s.client('ayse').keys('openai', 'anthropic')}; };
const goal = 'Şehirleri karşılaştıran bir rapor yaz', team = {goal, lang: 'tr', models: [target.openai, target.anthropic]};
const drafted = async (c, difficulty = 'complex') => { const d = (await c.post('/api/agents/draft', {...team, difficulty})).body; return {goal, lang: 'tr', tasks: d.tasks.map(({level: _level, ...x}) => x), models: d.models, maxTokens: 300, consent: consent('openai', 'anthropic')}; };
const run = async (c, body) => { const plan = await c.post('/api/agents/plan', body); return plan.status === 200 ? c.post('/api/agents', {...body, planId: plan.body.planId}) : plan; };

test('RC106: a draft is free and names a reason for each model', async t => {
  const {s, c} = await open(t), d = (await c.post('/api/agents/draft', {...team, difficulty: 'complex'})).body;
  assert.equal(d.tasks.length, 6);
  assert.equal(d.models.critic.provider === d.models.do.provider, false);
  assert.ok(Object.values(d.models).every(m => m.reason));
  assert.equal((await c.post('/api/agents/draft', {...team, goal: 'merhaba', difficulty: 'simple'})).body.tasks.length, 1);
  assert.equal(s.calls.length, 0);
});
test('RC106: one approved plan runs the whole team, streams progress and bills every call', async t => {
  const {s, c} = await open(t, {handler: x => reply(x.provider, 'çalışma')}), body = await drafted(c);
  assert.equal((await c.post('/api/agents/plan', {...body, consent: consent('openai')})).body.error, 'cloud_consent_required');
  assert.equal((await c.post('/api/agents/plan', {...body, localOnly: true})).body.error, 'privacy_local_only_violation');
  assert.equal((await c.post('/api/agents', body)).body.error, 'plan_invalid');
  const plan = (await c.post('/api/agents/plan', body)).body;
  assert.ok(plan.reserved.calls <= 16 && plan.estimatedUsd > 0);
  assert.equal((await c.post('/api/agents', {...body, goal: 'başka', planId: plan.planId})).body.error, 'plan_changed');
  assert.equal(s.calls.length, 0);
  const out = await run(c, body), {done} = out.lines.at(-1);
  assert.equal(done.status, 'completed');
  assert.equal(done.tasks.length, 6);
  assert.ok(out.lines.filter(l => l.event?.status === 'running').length === 6);
  assert.equal(s.calls.length, 6);
  const me = (await c.get('/api/me')).body;
  assert.equal(me.usageToday.calls, 6);
  assert.ok(Math.abs(me.spentTodayUsd - done.totals.observedUsd) < 1e-12);
});
test('RC106: budgets stop a team before its first call; failures are resumed without paying twice', async t => {
  let broken = true;
  const {s, c} = await open(t, {handler: x => broken && x.text.includes('Nihai sonucu ver') ? json({}, 500) : reply(x.provider, 'çalışma')}), body = await drafted(c);
  for (const m of Object.values(body.models)) delete m.fallback;
  assert.equal((await c.post('/api/agents/plan', {...body, budgetUsd: 0.000001})).body.error, 'estimated_budget_exceeded');
  await c.put('/api/settings', {budget: {perRequestUsd: null, dailyUsd: 0.000001}});
  assert.equal((await c.post('/api/agents/plan', body)).body.error, 'daily_budget_exceeded');
  await c.put('/api/settings', {budget: {perRequestUsd: null, dailyUsd: null}});
  assert.equal(s.calls.length, 0);
  const first = (await run(c, body)).lines.at(-1).done;
  assert.equal(first.status, 'failed');
  assert.equal(first.resumable, true);
  broken = false;
  const before = s.calls.length, resume = first.tasks.filter(x => x.text).map(({id, key, text, provider, model}) => ({id, key, text, provider, model}));
  const second = (await run(c, {...body, resume})).lines.at(-1).done;
  assert.equal(second.status, 'completed');
  assert.equal(s.calls.length - before, 6 - resume.length);
});
test('RC106: a model may propose the task list, never start it', async t => {
  const good = JSON.stringify({tasks: [{id: 'a', role: 'researcher', instruction: 'Topla', after: []}, {id: 'b', role: 'implementer', instruction: 'Yaz', after: ['a']}]});
  let text = good;
  const {s, c} = await open(t, {handler: x => reply(x.provider, text)}), body = {...team, planner: target.openai, consent: consent('openai')};
  const ask = async () => { const {planId} = (await c.post('/api/agents/planner/plan', body)).body; return (await c.post('/api/agents/planner', {...body, planId})).body; };
  assert.deepEqual((await ask()).draft.tasks.map(x => x.id), ['a', 'b']);
  assert.equal(s.calls.length, 1);
  text = JSON.stringify({tasks: [{id: 'a', role: 'implementer', instruction: 'x', after: [], tool: 'shell'}]});
  const bad = await ask();
  assert.deepEqual([bad.draft, bad.error], [null, 'invalid_planner_output']);
});
test('RC106: closing the page stops the team', async t => {
  const {s, c} = await open(t, {handler: x => new Promise((_, no) => x.signal.addEventListener('abort', () => no(x.signal.reason), {once: true}))}), body = await drafted(c);
  const {planId} = (await c.post('/api/agents/plan', body)).body, stop = new AbortController();
  const {token} = await import('../helpers/server.mjs');
  const sent = fetch(s.base + '/api/agents', {method: 'POST', signal: stop.signal, headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + token('ayse')}, body: JSON.stringify({...body, planId})}).then(r => r.text()).catch(() => 'closed');
  while (s.calls.length < 2) await new Promise(r => setTimeout(r, 5));
  stop.abort();
  assert.equal(await sent, 'closed');
  for (let i = 0; i < 200 && Object.keys(s.web.store.get('ayse').ledger).every(d => Object.keys(s.web.store.get('ayse').ledger[d].reserved).length); i++) await new Promise(r => setTimeout(r, 10));
  assert.equal(s.calls.length, 2);
  assert.ok(s.calls.every(x => x.signal.aborted));
});

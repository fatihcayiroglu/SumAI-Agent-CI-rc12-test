// RC110: broken, malicious and oversized input against every route that takes a body, and races
// against everything that costs money. No reply may be a crash and nothing may be sent or paid twice.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {startServer, target, consent, reply, KEYS} from '../helpers/server.mjs';

const source = readFileSync(new URL('../../src/app.mjs', import.meta.url), 'utf8');
/** Read from the program itself, so a new route cannot be forgotten. */
const routes = [...source.matchAll(/api\.(post|put)\('([^']+)'/g)].map(m => [m[1].toUpperCase(), '/api' + m[2].replace(/:\w+/g, 'x')]);
const deep = (n, inner = 1) => { let x = inner; for (let i = 0; i < n; i++) x = {a: x}; return x; };
const NASTY = '<img src=x onerror=alert(1)>\u0000\u202E\uD800{{constructor}}${7*7}\'";--../../etc/passwd';
const values = [null, [], 'x', 5, true, {}, {__proto__: null, constructor: {prototype: {polluted: 1}}}, deep(200), Array(2000).fill({}), NASTY, -0, 1e308];
const fields = ['question', 'targets', 'text', 'tool', 'input', 'name', 'steps', 'inputs', 'schedule', 'goal', 'tasks', 'models', 'url', 'token', 'answers', 'sources', 'history', 'key', 'budget', 'policy', 'entry', 'enabled', 'planId', 'request', 'image', 'consent', 'source', 'cases', 'cloud', 'notes', 'items', 'format', 'memory', 'file'];

const last = r => r.lines ? r.lines.at(-1).done : r.body;

test('RC110: no malformed body crashes a route, reaches a provider or changes an object prototype', async t => {
  const s = await startServer(), c = await s.client('ayse').keys('openai');
  t.after(() => s.close());
  assert.ok(routes.length > 40, 'routes were found');
  const bodies = [...values.slice(5), ...fields.flatMap(f => values.map(v => ({[f]: v}))), ...values.map(v => Object.fromEntries(fields.map(f => [f, v])))];
  const raw = ['{', '', 'null', '"x"', '[1', '{"__proto__":{"polluted":1}}', '{"a":' + '['.repeat(50_000) + ']'.repeat(50_000) + '}', '\uFEFF{}'];
  const problems = [];
  await Promise.all(routes.map(async ([method, path]) => {
    if (path === '/api/logout') return;
    for (const body of bodies) { const r = await c.send(method, path, body); if (r.status >= 500 && r.body?.error !== 'server_busy' || r.lines?.some(l => l.error === 'internal_error')) problems.push([method, path, JSON.stringify(body).slice(0, 80), r.status, r.text.slice(0, 60)]); }
    for (const body of raw) { const r = await fetch(s.base + path, {method, body, headers: {Authorization: c.authorization, 'Content-Type': 'application/json'}}); if (r.status >= 500) problems.push([method, path, body.slice(0, 40), r.status]); await r.text(); }
  }));
  assert.deepEqual([problems.slice(0, 20), s.logs.filter(l => l.event === 'request_failed').slice(0, 10)], [[], []]);
  assert.equal(s.calls.length, 0);
  assert.equal(/** @type {any} */ ({}).polluted, undefined);
  assert.equal((await c.get('/api/me')).status, 200);
});
test('RC110: text built to make patterns slow is still answered quickly', async t => {
  const s = await startServer({env: {SUMAI_EXECUTE_PER_MINUTE: '1000'}}), c = s.client('ayse'), slow = [];
  t.after(() => s.close());
  await c.put('/api/memory', {enabled: true});
  const texts = ['a'.repeat(60_000), ' '.repeat(60_000) + 'x', '1,'.repeat(30_000), '1.000'.repeat(12_000), '- '.repeat(30_000), '['.repeat(60_000), 'http://'.repeat(8000), '"'.repeat(59_999), 'ignore '.repeat(8000), 'şifre '.repeat(10_000), '$'.repeat(60_000), 'a@'.repeat(30_000), '\n'.repeat(60_000), 'A.B.'.repeat(15_000), '`'.repeat(60_000), 'x = '.repeat(15_000), '1 + '.repeat(15_000), '((('.repeat(20_000)];
  for (const text of texts) for (const [path, body] of [['/api/verify', {question: 'Kaç?', lang: 'tr', answers: [{id: 'a', text}, {id: 'b', text: text + ' 5'}]}], ['/api/tools/run', {tool: 'text', input: {text}}], ['/api/tools/run', {tool: 'table', input: {text}}], ['/api/tools/run', {tool: 'json', input: {text}}], ['/api/tools/run', {tool: 'code_check', input: {text}}], ['/api/tools/run', {tool: 'compare', input: {before: text, after: text + 'x'}}],
    ['/api/memory', {text: text.slice(0, 600)}], ['/api/memory/summary', {history: [{role: 'user', content: text.slice(0, 8000)}]}], ['/api/agents/draft', {goal: text.slice(0, 6000), lang: 'tr', models: [target.openai]}]]) {
    const began = performance.now(), r = await c.post(path, body), ms = performance.now() - began;
    if (r.status >= 500 || ms > 2000) slow.push([path, body.tool ?? '', text.slice(0, 12), r.status, Math.round(ms)]);
  }
  assert.deepEqual(slow, []);
});
test('RC110: one approval pays once, however often and however fast it is sent', async t => {
  const s = await startServer({handler: async x => { await new Promise(r => setTimeout(r, 30)); return reply(x.provider, 'cevap'); }}), c = await s.client('ayse').keys('openai');
  t.after(() => s.close());
  const all = work => Promise.all(Array.from({length: 12}, work)), good = list => list.filter(r => r.status === 200 && !r.lines?.at(-1).error).length;
  const chat = {question: 'Merhaba', targets: [target.openai], strategy: 'parallel', consent: consent('openai')}, a = (await c.post('/api/plan', chat)).body;
  assert.equal(good(await all(() => c.post('/api/chat', {...chat, planId: a.planId}))), 1);
  const tool = {tool: 'ask_model', input: {...target.openai, prompt: 'x'}}, b = (await c.post('/api/tools/plan', tool)).body;
  assert.equal(good(await all(() => c.post('/api/tools/run', {...tool, planId: b.planId}))), 1);
  const {id} = (await c.post('/api/workflows', {name: 'x', steps: [{id: 'a', ...tool}]})).body, run = last(await c.post(`/api/workflows/${id}/runs`, {})), w = (await c.post(`/api/runs/${run.id}/approval`)).body;
  assert.equal(good(await all(() => c.post(`/api/runs/${run.id}/approve`, {planId: w.planId}))), 1);
  // Several approvals of the same step: only one can win.
  const again = last(await c.post(`/api/workflows/${id}/runs`, {})), many = await Promise.all([1, 2, 3].map(() => c.post(`/api/runs/${again.id}/approval`)));
  await Promise.all(many.map(p => c.post(`/api/runs/${again.id}/approve`, {planId: p.body.planId})));
  assert.equal(s.calls.length, 4);
});
test('RC110: many people at once never see each other, and keys stay out of replies, logs and files', async t => {
  const s = await startServer({handler: x => reply(x.provider, 'yanıt ' + /kisi-\d+/.exec(x.text)?.[0])});
  t.after(() => s.close());
  await Promise.all(Array.from({length: 24}, async (_, i) => {
    const me = `kisi-${i}`, c = await s.client('u' + i).keys('openai');
    await c.put('/api/memory', {enabled: true});
    await c.post('/api/memory', {text: `Benim adım ${me} ve toplantı salı`});
    const flow = (await c.post('/api/workflows', {name: me, steps: [{id: 'a', tool: 'text', input: {text: me}}]})).body.id;
    // The server may say it is busy; the person tries again.
    const patient = async work => { for (;;) { const r = await work(); if (r.status !== 503) return r; assert.equal(r.body.error, 'server_busy'); await new Promise(done => setTimeout(done, 20)); } };
    for (let n = 0; n < 4; n++) {
      const [answer] = await Promise.all([patient(() => c.chat({question: `${me} toplantı ne zaman ${n}?`, targets: [target.openai], strategy: 'parallel', consent: consent('openai'), memory: {chat: 'c', project: null}})), c.post(`/api/workflows/${flow}/runs`, {}), c.post('/api/tools/run', {tool: 'text', input: {text: me}})]);
      assert.equal(answer.status, 200, answer.text);
      for (const x of answer.text.match(/kisi-\d+/g) ?? []) assert.equal(x, me);
    }
    for (const path of ['/api/tools', '/api/memory', '/api/me', '/api/memory/export', '/api/evidence']) { const {text} = await c.get(path); for (const x of text.match(/kisi-\d+/g) ?? []) assert.equal(x, me, path); assert.ok(!text.includes(KEYS.openai)); }
  }));
  assert.ok(!JSON.stringify(s.logs).includes(KEYS.openai) && !/kisi-/.test(JSON.stringify(s.logs)), 'logs hold neither keys nor text');
});

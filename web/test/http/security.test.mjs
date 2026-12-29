import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, rmSync, statSync, mkdtempSync} from 'node:fs';
import {request} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startServer, reply, json, target, consent, token, KEYS} from '../helpers/server.mjs';
import {loadConfig} from '../../src/config.mjs';

const one = {question: 'Merhaba', targets: [target.openai], consent: consent('openai')};
const open = async (t, options) => { const s = await startServer(options); t.after(() => s.close()); return s; };
const vault = {SUMAI_VAULT_KEY: Buffer.alloc(32, 7).toString('base64')};

test('every data route needs a valid access token', async t => {
  const s = await open(t), anon = s.client(null);
  for (const [method, path] of [['GET', '/api/me'], ['GET', '/api/evidence'], ['POST', '/api/verify'], ['POST', '/api/verify/review/plan'], ['POST', '/api/verify/review'], ['POST', '/api/verify/code'], ['POST', '/api/agents/draft'], ['GET', '/api/tools'], ['PUT', '/api/tools/policy'], ['POST', '/api/tools/plan'], ['POST', '/api/tools/run'], ['DELETE', '/api/tools/history'], ['POST', '/api/tools/servers/plan'], ['POST', '/api/tools/servers'], ['PUT', '/api/tools/servers/x'], ['DELETE', '/api/tools/servers/x'],
    ['POST', '/api/workflows'], ['PUT', '/api/workflows/x'], ['DELETE', '/api/workflows/x'], ['PUT', '/api/workflows/x/schedule'], ['POST', '/api/workflows/x/runs'], ['GET', '/api/runs/x'], ['DELETE', '/api/runs/x'], ['POST', '/api/runs/x/approval'], ['POST', '/api/runs/x/approve'], ['POST', '/api/runs/x/retry'], ['POST', '/api/runs/x/stop'], ['GET', '/api/memory'], ['PUT', '/api/memory'], ['POST', '/api/memory'], ['DELETE', '/api/memory'], ['GET', '/api/memory/export'], ['POST', '/api/memory/import'], ['POST', '/api/memory/summary'], ['POST', '/api/memory/projects'], ['DELETE', '/api/memory/projects/x'], ['PUT', '/api/memory/notes/x'], ['DELETE', '/api/memory/notes/x'], ['GET', '/api/learning'], ['PUT', '/api/learning'], ['DELETE', '/api/learning'], ['POST', '/api/agents/planner/plan'], ['POST', '/api/agents/planner'], ['POST', '/api/agents/plan'], ['POST', '/api/agents'], ['POST', '/api/sources/plan'], ['POST', '/api/sources'], ['POST', '/api/sources/check'], ['POST', '/api/sources/answer/plan'], ['POST', '/api/sources/answer'], ['POST', '/api/plan'], ['POST', '/api/chat'], ['POST', '/api/judge/plan'], ['POST', '/api/judge'], ['POST', '/api/image/plan'], ['POST', '/api/image'], ['POST', '/api/upload'], ['PUT', '/api/keys/openai'], ['DELETE', '/api/keys/openai'], ['PUT', '/api/settings'], ['POST', '/api/vote'], ['DELETE', '/api/data'], ['GET', '/api/stats?userId=ayse']]) {
    assert.equal((await anon.send(method, path, method === 'GET' || method === 'DELETE' ? undefined : {})).status, 401, `${method} ${path}`);
  }
  const good = token('a'), bad = {unknown: 'f'.repeat(64), short: 'abc', prefix: good.slice(0, 40), longer: good + '0', case: good.toUpperCase(), name: 'a', empty: ''};
  for (const [name, value] of Object.entries(bad)) assert.equal((await anon.get('/api/me', {Authorization: 'Bearer ' + value})).status, 401, name);
  assert.equal((await anon.get('/api/me?token=' + good)).status, 401, 'tokens are not accepted in URLs');
  assert.equal((await s.client('a').get('/api/me')).status, 200);
});
test('users cannot see or use each other\'s keys, plans, cache, settings or evidence', async t => {
  const s = await open(t, {env: vault}), ayse = await s.client('ayse').keys('openai'), mehmet = s.client('mehmet');
  await ayse.put('/api/settings', {budget: {perRequestUsd: 1, dailyUsd: 2}});
  const mine = await ayse.chat(one);
  assert.equal(mine.status, 200);
  await ayse.post('/api/vote', {...target.openai, vote: 1});
  assert.equal((await mehmet.post('/api/plan', one)).body.error, 'missing_api_key');
  const me = (await mehmet.get('/api/me')).body;
  assert.deepEqual([me.votes, me.budget, me.spentTodayUsd, me.totalChats], [{}, {perRequestUsd: null, dailyUsd: null}, 0, 0]);
  assert.deepEqual((await mehmet.get('/api/evidence')).body.performance, []);
  const plan = await ayse.post('/api/plan', {...one, question: 'yeni'});
  await mehmet.put('/api/keys/openai', {key: KEYS.openai});
  assert.equal((await mehmet.post('/api/chat', {...one, question: 'yeni', planId: plan.body.planId})).body.error, 'plan_invalid');
  const n = s.calls.length, same = await mehmet.chat(one);
  assert.equal(same.body.cached, false, 'the same question must not come from another user\'s cache');
  assert.equal(s.calls.length, n + 1);
});
test('used, expired and altered plans are refused before any call', async t => {
  let clock = Date.now();
  const s = await open(t, {now: () => clock}), c = await s.client('ayse').keys('openai', 'gemini');
  const plan = async () => (await c.post('/api/plan', one)).body.planId;
  assert.equal((await c.post('/api/chat', one)).body.error, 'plan_invalid');
  assert.equal((await c.post('/api/chat', {...one, planId: 'uydurma'})).body.error, 'plan_invalid');
  assert.equal((await c.post('/api/chat', {...one, question: 'başka', planId: await plan()})).body.error, 'plan_changed');
  assert.equal((await c.post('/api/chat', {...one, maxTokens: 2000, planId: await plan()})).body.error, 'plan_changed');
  assert.equal((await c.post('/api/chat', {...one, targets: [target.openai, target.gemini], consent: consent('openai', 'gemini'), planId: await plan()})).body.error, 'plan_changed');
  const swapped = await plan();
  await c.put('/api/keys/openai', {key: 'sk-another-key-1234567'});
  assert.equal((await c.post('/api/chat', {...one, planId: swapped})).body.error, 'plan_changed');
  const old = await plan();
  clock += 121_000;
  assert.equal((await c.post('/api/chat', {...one, planId: old})).body.error, 'plan_expired');
  assert.equal(s.calls.length, 0);
  const good = await plan();
  assert.equal((await c.post('/api/chat', {...one, planId: good})).status, 200);
  assert.equal((await c.post('/api/chat', {...one, planId: good})).body.error, 'plan_invalid');
  assert.equal(s.calls.length, 1);
});
test('two simultaneous uses of one plan make one call', async t => {
  const s = await open(t), c = await s.client('ayse').keys('openai');
  const {planId} = (await c.post('/api/plan', one)).body;
  const results = await Promise.all([1, 2, 3].map(() => c.post('/api/chat', {...one, planId})));
  assert.equal(results.filter(r => r.status === 200).length, 1);
  assert.equal(s.calls.length, 1);
});
test('no cloud call without consent for that exact provider; local-only blocks cloud entirely', async t => {
  const s = await open(t), c = await s.client('ayse').keys('openai', 'gemini'), code = async b => (await c.post('/api/plan', {...one, ...b})).body;
  assert.equal((await code({consent: undefined})).error, 'cloud_consent_required');
  assert.equal((await code({consent: {allowCloud: 'true', providers: ['openai']}})).error, 'cloud_consent_required');
  assert.deepEqual(await code({targets: [target.openai, target.gemini]}), {error: 'cloud_consent_required', details: {providers: ['gemini']}});
  assert.equal((await code({localOnly: true})).error, 'privacy_local_only_violation');
  assert.equal((await code({localOnly: true, targets: [target.ollama, target.openai]})).error, 'privacy_local_only_violation');
  assert.equal((await c.post('/api/image/plan', {image: {sha256: 'a'.repeat(64), mimeType: 'image/png', bytes: 5}, request: {question: 'ne?', model: target.gemini.model, localOnly: true, consent: consent('gemini')}})).body.error, 'privacy_local_only_violation');
  assert.equal((await c.post('/api/judge/plan', {question: 'q', judge: target.openai, localOnly: true, consent: consent('openai'), candidates: [{text: 'a', ...target.gemini}, {text: 'b', ...target.ollama}]})).body.error, 'privacy_local_only_violation');
  assert.equal(s.calls.length, 0);
  const local = await c.chat({question: 'yerel', targets: [target.ollama], localOnly: true});
  assert.equal(local.status, 200);
  assert.ok(s.calls.every(x => new URL(x.url).hostname === '127.0.0.1'));
});
test('API keys never appear in responses, logs, stored files or errors', async t => {
  const lines = [], original = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  t.after(() => { console.log = original; });
  const s = await open(t, {env: vault}), c = await s.client('ayse').keys('openai', 'gemini');
  s.state.handler = x => x.provider === 'openai' ? reply('openai', 'anahtarın: ' + KEYS.openai) : json({error: {message: 'bad key ' + KEYS.gemini}}, 401);
  const seen = [await c.chat({...one, targets: [target.openai, target.gemini], consent: consent('openai', 'gemini')}), await c.get('/api/me'), await c.get('/api/evidence'), await c.put('/api/keys/openai', {key: KEYS.openai}), await c.post('/api/plan', {...one, question: 'şifrem ' + KEYS.openai})];
  assert.equal(seen[4].body.error, 'credential_in_input');
  assert.equal(seen[0].body.results.find(r => r.provider === 'openai').error, 'credential_echo');
  const stored = readdirSync(join(s.dataDir, 'users')).map(f => readFileSync(join(s.dataDir, 'users', f), 'utf8')).join('');
  assert.ok(stored.includes('"openai":{"iv"'));
  const everything = seen.map(r => r.text + JSON.stringify([...r.headers])).join('') + stored + JSON.stringify(s.logs) + lines.join('');
  for (const key of Object.values(KEYS)) assert.ok(!everything.includes(key));
  assert.ok(!stored.includes('Merhaba') && !stored.includes('ayse'), 'neither prompts nor raw user ids are stored');
  assert.ok(s.calls.every(x => !x.url.includes('AIza')), 'keys travel in headers, not URLs');
});
test('a stored key only opens for its own user and provider', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sumai-vault-')), s = await startServer({env: vault, dir});
  await s.client('ayse').keys('openai');
  await s.close({keep: true});
  const again = await startServer({env: vault, dir});
  assert.equal((await again.client('ayse').get('/api/me')).body.providers.find(p => p.id === 'openai').key, 'user', 'survives a restart');
  await again.close({keep: true});
  const {UserStore} = await import('../../src/store.mjs'), {keyVault} = await import('../../src/vault.mjs'), store = new UserStore({dir});
  const v = keyVault({store, vaultKey: Buffer.alloc(32, 7)});
  store.get('mehmet').keys.openai = store.get('ayse').keys.openai;
  store.get('ayse').keys.gemini = store.get('ayse').keys.openai;
  assert.equal(v.read('ayse', 'openai'), KEYS.openai);
  assert.equal(v.read('mehmet', 'openai'), null);
  assert.equal(v.read('ayse', 'gemini'), null);
  assert.equal(keyVault({store, vaultKey: Buffer.alloc(32, 8)}).read('ayse', 'openai'), null);
});
test('cross-site requests and foreign hosts are refused', async t => {
  const s = await open(t), c = s.client('ayse');
  assert.equal((await c.get('/api/me', {Origin: 'https://evil.example'})).status, 403);
  assert.equal((await c.get('/api/me', {Origin: 'null'})).status, 403);
  assert.equal((await c.get('/api/me', {Origin: s.base})).status, 200);
  assert.equal((await c.get('/api/me')).headers.get('access-control-allow-origin'), null);
  const local = await startServer({single: true});
  t.after(() => local.close());
  const raw = headers => new Promise((resolve, reject) => { request(local.base + '/api/me', {headers: {Authorization: 'Bearer ' + local.web.localToken, ...headers}}, r => { r.resume(); resolve(r.statusCode); }).on('error', reject).end(); });
  assert.equal(await raw({Host: 'evil.example'}), 403, 'DNS rebinding');
  assert.equal(await raw({'Sec-Fetch-Site': 'cross-site'}), 403);
  assert.equal(await raw({}), 200);
  assert.equal(await raw({Authorization: ''}), 401, 'other programs on this machine need the token too');
});
test('unsafe configurations are refused', () => {
  assert.throws(() => loadConfig({HOST: '0.0.0.0'}), /requires SUMAI_WEB_USERS/);
  assert.throws(() => loadConfig({SUMAI_VAULT_KEY: 'kisa'}), /32 random bytes/);
  const k = 'k'.repeat(32);
  for (const raw of ['ayse', 'ayse:kisa', `ayse:${k},ayse:${k}x`, `ayse:${k},mehmet:${k}`, `a/b:${k}`, `ayse:${k}:x`]) assert.throws(() => loadConfig({SUMAI_WEB_USERS: raw}), /SUMAI_WEB_USERS/, raw);
  assert.equal(loadConfig({}).host, '127.0.0.1');
  assert.deepEqual(loadConfig({HOST: '0.0.0.0', SUMAI_WEB_USERS: `ayse:${k}`}).users, {ayse: k});
});
test('the single user\'s token is random, private and survives a restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sumai-token-')), first = await startServer({single: true, dir}), other = await startServer({single: true});
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  await other.close();
  assert.match(first.web.localToken, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first.web.localToken, other.web.localToken);
  if (process.platform !== 'win32') assert.equal(statSync(join(dir, 'access-token')).mode & 0o777, 0o600);
  await first.close({keep: true});
  const again = await startServer({single: true, dir});
  assert.equal(again.web.localToken, first.web.localToken);
  assert.equal((await again.client('local').get('/api/me')).body.user, 'local');
  await again.close({keep: true});
});
test('custom endpoints cannot reach internal or unlisted hosts', async t => {
  const s = await open(t, {env: {SUMAI_CUSTOM_HOSTS: 'llm.example.com,127.0.0.1'}}), c = s.client('ayse');
  for (const host of ['169.254.169.254', 'localhost', 'evil.example', 'llm.example.com.evil.example', 'llm.example.com@127.0.0.1', '__proto__']) assert.equal((await c.put('/api/settings', {custom: {host}})).status, 403, host);
  assert.equal((await c.put('/api/settings', {custom: {host: '127.0.0.1'}})).status, 400, 'even a listed address must be a public name');
  assert.equal((await c.put('/api/settings', {custom: {host: 'llm.example.com'}})).status, 200);
  assert.equal((await c.put('/api/settings', {custom: {host: 'llm.example.com', url: 'http://10.0.0.1'}})).status, 200);
  assert.deepEqual((await c.get('/api/me')).body.custom, {host: 'llm.example.com'});
  for (const model of ['../../../admin', 'a?x=1', 'a#b', 'a b', 'x'.repeat(200)]) assert.equal((await c.post('/api/plan', {...one, targets: [{provider: 'gemini', model}], consent: consent('gemini')})).status, 400, model);
});
test('hostile property names and malformed bodies are plain errors', async t => {
  const s = await open(t), c = await s.client('ayse').keys('openai'), auth = {Authorization: 'Bearer ' + token('ayse'), 'Content-Type': 'application/json'};
  const raw = (path, body) => fetch(s.base + path, {method: 'POST', headers: auth, body});
  assert.equal((await raw('/api/plan', '{bozuk')).status, 400);
  assert.equal((await raw('/api/plan', '[]')).status, 400);
  assert.equal((await raw('/api/plan', '{"__proto__":{"allowCloud":true},"question":"a"}')).status, 400);
  assert.equal((await raw('/api/plan', JSON.stringify({question: 'x'.repeat(3e6)}))).status, 413);
  for (const provider of ['__proto__', 'constructor', 'toString']) {
    assert.equal((await c.put('/api/keys/' + provider, {key: 'sk-1234567890'})).status, 400, provider);
    assert.equal((await c.post('/api/vote', {provider, model: 'x', vote: 1})).status, 400);
  }
  for (const body of [{budget: {perRequestUsd: -1, dailyUsd: null}}, {budget: {perRequestUsd: 'x', dailyUsd: null}}, {budget: null}, {admin: true}, {rate: {...target.openai, inputUsdPerMillion: 1}}]) assert.equal((await c.put('/api/settings', body)).status, 400, JSON.stringify(body));
  assert.equal({}.allowCloud, undefined);
  assert.deepEqual(s.logs, [], 'none of these is an internal error');
});
test('rate and concurrency limits', async t => {
  const s = await open(t, {env: {SUMAI_USER_PER_MINUTE: '5', SUMAI_CONCURRENT_PER_USER: '1'}}), c = s.client('ayse');
  let last;
  for (let i = 0; i < 6; i++) last = await c.get('/api/me');
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers.get('retry-after')) > 0);
  assert.equal((await s.client('mehmet').get('/api/me')).status, 200, 'one user cannot use up another\'s limit');
  let release;
  const gate = new Promise(r => { release = r; }), s2 = await open(t, {env: {SUMAI_CONCURRENT_PER_USER: '1'}, handler: async x => { await gate; return reply(x.provider, 'ok'); }}), z = await s2.client('zeynep').keys('openai');
  const [a, b] = [await z.post('/api/plan', one), await z.post('/api/plan', {...one, question: 'iki'})];
  const first = z.post('/api/chat', {...one, planId: a.body.planId});
  while (!s2.calls.length) await new Promise(r => setTimeout(r, 5));
  assert.equal((await z.post('/api/chat', {...one, question: 'iki', planId: b.body.planId})).status, 429);
  release();
  assert.equal((await first).status, 200);
  assert.equal((await z.chat({...one, question: 'üç'})).status, 200, 'the slot is returned');
});
test('security headers and static files', async t => {
  const s = await open(t), page = await fetch(s.base + '/'), csp = page.headers.get('content-security-policy');
  assert.equal(page.status, 200);
  assert.ok(!/unsafe-inline|unsafe-eval|\*;/.test(csp));
  assert.match(csp, /frame-ancestors 'none'/);
  assert.ok(!csp.includes('http'), 'no outside source is allowed');
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('x-powered-by'), null);
  const html = await page.text();
  assert.ok(!/<script(?![^>]*src=)|\son\w+=|\sstyle=|<style/.test(html), 'no inline script, handler or style');
  for (const path of ['/.env', '/server.mjs', '/package.json', '/data/users', '/..%2fpackage.json', '/src/app.mjs', '/data/access-token', '/../package/SKILL.md']) assert.equal((await fetch(s.base + path)).status, 404, path);
});
test('deletion removes everything stored about the user', async t => {
  const s = await open(t, {env: vault}), c = await s.client('ayse').keys('openai');
  await c.chat(one);
  assert.equal((await c.get('/api/me')).body.totalChats, 1);
  assert.equal(readdirSync(join(s.dataDir, 'users')).length, 1);
  assert.equal((await c.delete('/api/data')).status, 200);
  assert.equal(readdirSync(join(s.dataDir, 'users')).length, 0);
  const me = (await c.get('/api/me')).body;
  assert.equal(me.totalChats, 0);
  assert.equal(me.providers.find(p => p.id === 'openai').key, 'missing');
});
test('operator keys can be limited to named users', async t => {
  const s = await open(t, {env: {OPENAI_API_KEY: KEYS.openai, SUMAI_OPERATOR_KEYS: 'ayse'}});
  const status = async uid => (await s.client(uid).get('/api/me')).body.providers.find(p => p.id === 'openai').key;
  assert.equal(await status('ayse'), 'operator');
  assert.equal(await status('mehmet'), 'missing');
});
test('RC115: every route refuses strangers, and no route opens another person\'s records', async t => {
  const s = await startServer({env: {SUMAI_LOCAL_TOOLS: 'on'}, handler: x => reply(x.provider, 'SIR-CEVAP')});
  t.after(() => s.close());
  const source = readFileSync(new URL('../../src/app.mjs', import.meta.url), 'utf8'), routes = [...source.matchAll(/^\s*api\.(get|post|put|delete)\('([^']+)'/gm)].map(m => [m[1].toUpperCase(), '/api' + m[2]]);
  assert.ok(routes.length > 80, String(routes.length));
  for (const [method, path] of routes) {
    const url = path.replace(/:\w+/g, 'x1'), stranger = await s.client(null).send(method, url, method === 'GET' ? undefined : {}), wrong = await s.client(null).send(method, url, method === 'GET' ? undefined : {}, {Authorization: 'Bearer ' + '0'.repeat(64)});
    assert.deepEqual([stranger.status, wrong.status], [401, 401], method + ' ' + path);
  }
  const a = await s.client('ayse').keys('openai'), b = await s.client('mehmet').keys('openai');
  await a.put('/api/memory', {enabled: true});
  const note = (await a.post('/api/memory', {text: 'SIR-NOT toplantı odası'})).body, project = (await a.post('/api/memory/projects', {name: 'SIR-PROJE'})).body, flow = (await a.post('/api/workflows', {name: 'SIR-AKIS', steps: [{id: 'a', tool: 'ask_model', input: {...target.openai, prompt: 'SIR'}}]})).body;
  await a.put('/api/files/sir.txt', {text: 'SIR-DOSYA'});
  const run = (await a.post(`/api/workflows/${flow.id}/runs`, {inputs: {}})).lines.at(-1).done, task = {question: 'SIR-GOREV', lang: 'tr', mode: 'auto', model: target.openai, tools: [], hosts: [], consent: consent('openai')}, plan = (await a.post('/api/tasks/plan', task)).body;
  const made = (await a.post('/api/tasks', {...task, planId: plan.planId})).lines.at(-1).done;
  assert.equal(made.status, 'completed');
  const ids = {'/runs': run.id, '/tasks': made.id, '/workflows': flow.id, '/files': 'sir.txt', '/memory/notes': (note.item ?? note.items.at(-1)).id, '/memory/projects': (project.item ?? project.projects.at(-1)).id, '/tools/servers': 'x1', '/keys': 'gemini'};
  const before = JSON.stringify([(await a.get('/api/memory')).body, (await a.get('/api/tools')).body.workflows, (await a.get('/api/tasks/' + made.id)).body, (await a.get('/api/files')).body, (await a.get('/api/files/sir.txt')).body]);
  const sent = s.calls.length;
  for (const [method, path] of routes) {
    if (path === '/api/data') continue;
    const kind = Object.keys(ids).find(k => path.startsWith('/api' + k + '/:')), url = kind ? path.replace(/:\w+/, ids[kind]) : path;
    for (const body of method === 'GET' ? [undefined] : [{}, {planId: plan.planId}, {paused: true}, {schedule: null}, {text: 'x'}]) {
      const r = await b.send(method, url, body);
      assert.doesNotMatch(r.text, /SIR/, method + ' ' + url);
      assert.ok(r.status < 500, method + ' ' + url + ' ' + r.status);
    }
  }
  await b.delete('/api/data');
  assert.equal(JSON.stringify([(await a.get('/api/memory')).body, (await a.get('/api/tools')).body.workflows, (await a.get('/api/tasks/' + made.id)).body, (await a.get('/api/files')).body, (await a.get('/api/files/sir.txt')).body]), before);
  assert.equal(s.calls.length, sent);
  assert.doesNotMatch(JSON.stringify(s.logs), /SIR|sk-test/);
});

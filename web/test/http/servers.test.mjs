import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, realpathSync, rmSync, readFileSync, readdirSync, writeFileSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {startServer, target, json, reply} from '../helpers/server.mjs';
import {officialProgram, officialServer} from '../helpers/official.mjs';
import {toolServer} from '../helpers/mcp.mjs';
import {programIsolation} from '../../src/engine.mjs';
import {serverDesk} from '../../src/servers.mjs';

const open = async (t, options = {}) => { const s = await startServer({single: true, ...options}); t.after(() => s.close()); return {s, c: s.client('x')}; };
const connect = async (c, what, more = {}) => { const plan = await c.post('/api/tools/servers/plan', what); if (plan.status !== 200) return plan; return c.post('/api/tools/servers', {...what, ...more, planId: plan.body.planId}); };
const use = async (c, server, name, input) => { const tool = `mcp:${server.id}:${name}`, plan = await c.post('/api/tools/plan', {tool, input}); return plan.status === 200 ? c.post('/api/tools/run', {tool, input, planId: plan.body.planId}) : plan; };

for (const [mode, transport] of [['streamableHttp', 'http'], ['sse', 'sse']]) test(`RC112: the official reference server over ${transport}: tools, resources, prompts, test and refresh`, async t => {
  const url = await officialServer(t, mode), {c} = await open(t), [s] = (await connect(c, {url}, {title: 'Resmî'})).body.servers;
  assert.deepEqual([s.title, s.transport, s.tools.some(x => x.enabled)], ['Resmî', transport, false]);
  assert.ok(s.tools.length > 5 && s.resources.length && s.templates.length && s.prompts.length);
  assert.equal((await use(c, s, 'echo', {message: 'a'})).body.error, 'tool_switched_off');
  await c.put('/api/tools/servers/' + s.id, {tool: 'echo', enabled: true});
  assert.match((await use(c, s, 'echo', {message: 'merhaba'})).body.text, /merhaba/);
  assert.ok((await c.post(`/api/tools/servers/${s.id}/read`, {uri: s.resources[0].uri})).body.text.length > 20);
  assert.ok((await c.post(`/api/tools/servers/${s.id}/read`, {prompt: 'args-prompt', args: {city: 'Ankara'}})).body.text.includes('Ankara'));
  const check = (await c.post(`/api/tools/servers/${s.id}/test`)).body;
  assert.deepEqual([check.ok, check.changed, check.transport], [true, 0, transport]);
  assert.equal((await connect(c, {url, id: s.id})).body.servers[0].tools.find(x => x.name === 'echo').enabled, true, 'an unchanged tool stays on');
  assert.equal((await c.put('/api/tools/servers/' + s.id, {permission: 'allow'})).body.error, 'tool_needs_approval', 'an address can never run unasked');
  await c.put('/api/tools/servers/' + s.id, {permission: 'off'});
  assert.ok(!(await c.get('/api/tools')).body.tools.some(x => x.server));
  assert.equal((await c.delete('/api/tools/servers/' + s.id)).body.servers.length, 0);
});
test('RC112: official programs run isolated, keep their notes, and are used by a model', async t => {
  const wants = (name, args) => json({choices: [{index: 0, message: {role: 'assistant', content: null, tool_calls: [{id: 'c', type: 'function', function: {name, arguments: JSON.stringify(args)}}]}, finish_reason: 'tool_calls'}], usage: {prompt_tokens: 10, completion_tokens: 5, total_tokens: 15}});
  let turn = 0;
  const {s, c} = await open(t, {handler: () => turn++ ? reply('openai', 'Bitti') : wants('ext_read_graph', {})}), what = {program: officialProgram('server-memory')}, isolation = await programIsolation();
  if (!isolation.os && !isolation.node) {
    assert.equal((await c.post('/api/tools/servers/plan', what)).body.error, 'isolation_unavailable');
    t.diagnostic('no isolation on this computer: the program is refused');
    return;
  }
  const plan = (await c.post('/api/tools/servers/plan', what)).body;
  assert.equal(plan.level, isolation.os ? 'os' : 'node');
  const made = await connect(c, what, {env: {MEMORY_FILE_PATH: '{work}/notlar.jsonl', GIZLI: 'cok-gizli-deger'}}), [server] = made.body.servers;
  assert.deepEqual([server.transport, server.envNames, server.hasToken], ['stdio', ['MEMORY_FILE_PATH', 'GIZLI'], true]);
  assert.ok(!made.text.includes('cok-gizli-deger'));
  for (const tool of ['create_entities', 'read_graph']) await c.put('/api/tools/servers/' + server.id, {tool, enabled: true});
  const added = await use(c, server, 'create_entities', {entities: [{name: 'Elma', entityType: 'meyve', observations: ['kırmızı']}]});
  assert.equal(added.status, 200, added.text);
  assert.match((await use(c, server, 'read_graph', {})).body.text, /Elma/, 'the next start finds what the last one kept');
  const task = async () => { turn = 0; await c.keys('openai'); const b = {question: 'Oku', lang: 'tr', mode: 'auto', model: target.openai, tools: [`mcp:${server.id}:read_graph`], consent: {allowCloud: true, providers: ['openai']}}, p = (await c.post('/api/tasks/plan', b)).body; return (await c.post('/api/tasks', {...b, planId: p.planId})).lines.at(-1).done; };
  assert.equal((await task()).status, 'waiting_approval');
  const allowed = await c.put('/api/tools/servers/' + server.id, {permission: 'allow'});
  if (isolation.os) { const done = await task(); assert.deepEqual([done.status, done.calls[0].status], ['completed', 'done']); assert.match(done.calls[0].text, /Elma/); } else assert.equal(allowed.body.error, 'tool_needs_approval', 'only the strong isolation may go unasked');
  assert.match(readFileSync(join(s.dataDir, 'programs', server.id, 'notlar.jsonl'), 'utf8'), /Elma/);
  assert.doesNotMatch(readdirSync(s.dataDir, {recursive: true, withFileTypes: true}).filter(e => e.isFile()).map(e => readFileSync(join(e.parentPath, e.name), 'utf8')).join('\n'), /cok-gizli-deger/);
  await c.delete('/api/tools/servers/' + server.id);
  assert.ok(!existsSync(join(s.dataDir, 'programs', server.id)));
});
test('RC112: with a vault key credentials survive a restart, encrypted and bound to their address', async t => {
  const m = await toolServer(t), env = {SUMAI_VAULT_KEY: randomBytes(32).toString('base64')}, first = await startServer({single: true, env}), [s] = (await connect(first.client('x'), {url: m.url}, {token: 'uzun-gizli-anahtar'})).body.servers;
  await first.close({keep: true});
  assert.doesNotMatch(readdirSync(first.dataDir, {recursive: true, withFileTypes: true}).filter(e => e.isFile()).map(e => readFileSync(join(e.parentPath, e.name), 'utf8')).join('\n'), /uzun-gizli-anahtar/);
  const {c} = await open(t, {env, dir: first.dataDir});
  await c.post(`/api/tools/servers/${s.id}/test`);
  assert.equal(m.state.headers.at(-1).authorization, 'Bearer uzun-gizli-anahtar');
  const other = await toolServer(t);
  await connect(c, {url: other.url, id: s.id});
  assert.ok(other.state.headers.length && other.state.headers.every(h => !h.authorization), 'another address does not get it');
});
test('RC112: no programs where people share the server, none with it switched off, no folder with keys', async t => {
  const shared = await startServer({env: {SUMAI_LOCAL_TOOLS: 'on'}});
  t.after(() => shared.close());
  for (const r of [await shared.client('ayse').post('/api/tools/servers/plan', {program: process.execPath}), await shared.client('ayse').get('/api/tools/servers/discover')]) assert.equal(r.body.error, 'programs_not_allowed');
  const {c} = await open(t, {env: {SUMAI_LOCAL_PROGRAMS: 'off'}});
  assert.equal((await c.post('/api/tools/servers/plan', {program: process.execPath})).body.error, 'programs_not_allowed');
  const own = await open(t);
  for (const [b, code] of [[{program: 'node'}, 'invalid_program'], [{program: officialProgram('server-memory'), folders: [{path: own.s.dataDir, write: true}]}, /folder_not_allowed|isolation/], [{program: join(own.s.dataDir, 'yok.js')}, 'program_not_found']]) assert.match((await own.c.post('/api/tools/servers/plan', b)).body.error, new RegExp(code));
});
test('RC112: servers of other programs are found without starting them or showing a secret', async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sumai-found-')));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  writeFileSync(join(dir, 'a.json'), JSON.stringify({mcpServers: {bir: {command: 'node', args: [join(dir, 's.js'), 'x'], env: {API_KEY: 'gizli-deger-123'}}, iki: {command: 'npx', args: ['-y', '@x/yok@1.2.3', 'c']}, uc: {url: 'https://mcp.example.com/mcp', headers: {Authorization: 'Bearer gizli-deger-123'}}, dort: {command: 'uvx', args: []}, bes: null}}));
  writeFileSync(join(dir, 'b.json'), '{bozuk');
  const desk = serverDesk(/** @type {any} */ ({config: {localPrograms: true}})), {found} = await desk.discover([['A', join(dir, 'a.json')], ['B', join(dir, 'b.json')], ['C', join(dir, 'yok.json')]]);
  assert.deepEqual(found.map(f => [f.title, f.program ?? f.install ?? f.url ?? f.unsupported]), [['bir', join(dir, 's.js')], ['iki', '@x/yok'], ['uc', 'https://mcp.example.com/mcp'], ['dort', 'uvx']]);
  assert.deepEqual([found[0].args, found[0].envNames, found[1].args], [['x'], ['API_KEY'], ['c']]);
  assert.ok(!JSON.stringify(found).includes('gizli-deger'));
});

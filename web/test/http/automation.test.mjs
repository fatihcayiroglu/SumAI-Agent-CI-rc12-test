import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startServer, json, reply} from '../helpers/server.mjs';
import {backgroundService, launchAgent, systemdUnit, windowsTask} from '../../src/background.mjs';
import {holdData} from '../../src/lock.mjs';
import {loadConfig} from '../../src/config.mjs';

const open = async (t, options = {}) => { const s = await startServer({single: true, ...options}); t.after(() => s.close()); return {s, c: s.client('x')}; };
const save = async (c, w) => { const r = await c.post('/api/workflows', w); assert.equal(r.status, 200, r.text); return r.body.id; };
const runs = async c => (await c.get('/api/tools')).body.runs, count = {name: 'Say', inputs: ['m'], steps: [{id: 'a', tool: 'text', input: {text: '{{input.m}}'}}]};
const local = {id: 'soru', tool: 'ask_model', input: {provider: 'ollama', model: 'llama3', prompt: 'Özetle'}}, cloud = {id: 'bulut', tool: 'ask_model', input: {provider: 'openai', model: 'gpt-6-luna', prompt: 'Özetle'}};
const daily = {every: 'day', at: '09:00', timeZone: 'UTC'}, T = '2026-06-01T08:00:00Z';

test('RC113: once, missed times by the person\'s choice, and nothing twice after a restart', async t => {
  let clock = Date.parse(T);
  const now = () => clock, first = await startServer({single: true, now}), c = first.client('x'), skip = await save(c, {...count, name: 'atla'}), late = await save(c, {...count, name: 'geç'}), once = await save(c, {...count, name: 'tek'});
  await c.put(`/api/workflows/${skip}/schedule`, {schedule: daily, inputs: {m: 'x'}});
  await c.put(`/api/workflows/${late}/schedule`, {schedule: daily, inputs: {m: 'x'}, missed: 'run'});
  assert.equal((await c.put(`/api/workflows/${once}/schedule`, {schedule: {every: 'once', date: '2026-05-30', at: '09:00', timeZone: 'UTC'}, inputs: {m: 'x'}})).body.error, 'schedule_in_past');
  await c.put(`/api/workflows/${once}/schedule`, {schedule: {every: 'once', date: '2026-06-01', at: '09:00', timeZone: 'UTC'}, inputs: {m: 'x'}});
  clock = Date.parse('2026-06-01T09:00:05Z');
  assert.equal(await first.web.tick(), 3);
  await first.close({keep: true});
  // Off for three days: one late run, not three; the other is listed; the single one is over.
  clock = Date.parse('2026-06-04T12:00:00Z');
  const {s, c: again} = await open(t, {now, dir: first.dataDir});
  assert.equal(await s.web.tick(), 1);
  assert.equal(await s.web.tick(), 0);
  const list = await runs(again);
  assert.deepEqual(list.filter(r => r.name === 'geç').map(r => [r.status, r.late]), [['completed', true], ['completed', false]]);
  assert.deepEqual(list.filter(r => r.name === 'atla').map(r => [r.status, r.reason]), [['missed', 'server_was_off'], ['completed', null]]);
  assert.equal(list.filter(r => r.name === 'tek').length, 1);
  assert.equal((await again.get('/api/tools')).body.workflows.find(w => w.id === once).schedule.nextAt, null);
});
test('RC113: a standing permission covers a model on this computer and a fixed page, never a paid step; editing removes it', async t => {
  let clock = Date.parse(T);
  const {s, c} = await open(t, {now: () => clock}), id = await save(c, {name: 'Karma', steps: [local, cloud]}), put = allow => c.put(`/api/workflows/${id}/schedule`, {schedule: daily, allow});
  assert.deepEqual((await c.get('/api/tools')).body.workflows[0].grantable, ['soru']);
  for (const allow of [['bulut'], ['soru', 'bulut'], ['yok'], 'soru']) assert.equal((await put(allow)).body.error, 'invalid_schedule');
  const page = url => c.post('/api/workflows', {name: 'p', steps: [{id: 'a', tool: 'text', input: {text: 'x'}}, {id: 's', tool: 'read_page', input: {url}}]});
  assert.deepEqual((await page('https://example.com/a')).body.workflows.at(-1).grantable, ['s']);
  assert.deepEqual((await page('https://example.com/?q={{a}}')).body.workflows.at(-1).grantable, [], 'a result could leave in the address');
  await c.keys('openai');
  await put(['soru']);
  clock = Date.parse('2026-06-01T09:00:05Z');
  await s.web.tick();
  assert.deepEqual([s.calls.map(x => x.provider), (await runs(c))[0].status, (await runs(c))[0].waiting.step], [['ollama'], 'waiting_approval', 'bulut']);
  await c.post(`/api/runs/${(await runs(c))[0].id}/stop`);
  await c.put('/api/workflows/' + id, {name: 'Karma', steps: [{...local, input: {...local.input, prompt: 'Başka'}}]});
  assert.deepEqual((await c.get('/api/tools')).body.workflows.find(w => w.id === id).schedule.allow, []);
  clock = Date.parse('2026-06-02T09:00:05Z');
  await s.web.tick();
  assert.deepEqual([s.calls.length, (await runs(c))[0].status], [1, 'waiting_approval']);
});
test('RC113: a passing error is tried again later, finished steps are not; a paid step never is', async t => {
  let clock = Date.parse(T), down = 2;
  const {s, c} = await open(t, {now: () => clock, handler: ({provider}) => provider === 'ollama' && down-- > 0 ? json({error: 'x'}, 503) : reply(provider, 'tamam')}), id = await save(c, {name: 'Tekrar', steps: [{id: 'ilk', tool: 'text', input: {text: 'x'}}, local]});
  await c.put(`/api/workflows/${id}/schedule`, {schedule: daily, allow: ['soru'], retries: 2});
  clock = Date.parse('2026-06-01T09:00:05Z');
  await s.web.tick();
  const failed = (await runs(c))[0], before = s.calls.length;
  assert.deepEqual([failed.status, Date.parse(failed.retryAt) - clock], ['failed', 60_000]);
  assert.equal(await s.web.tick(), 0, 'not before its time');
  for (let i = 0; i < 3 && (await runs(c))[0].status !== 'completed'; i++) { clock += 300_000; await s.web.tick(); }
  const [done] = await runs(c);
  assert.deepEqual([done.status, done.retryAt, done.steps[0].attempts, (await runs(c)).length], ['completed', null, 1, 1]);
  assert.ok(s.calls.length > before);
  clock += 3600_000;
  assert.equal(await s.web.tick(), 0);
});
test('RC113: a run cut off by the computer goes on after the start, and an outside step asks again', async t => {
  const before = await startServer({single: true, now: () => Date.parse(T)}), c = before.client('x'), a = await save(c, {...count, name: 'bir'}), b = await save(c, {...count, name: 'iki'});
  for (const [id, missed] of [[a, 'run'], [b, 'skip']]) await c.put(`/api/workflows/${id}/schedule`, {schedule: {event: 'start'}, inputs: {m: 'x'}, missed});
  // Chosen while the program is open: this start is over, the next one counts.
  assert.equal(await before.web.tick(), 0);
  assert.equal((await runs(c)).length, 0);
  await before.close({keep: true});
  const first = await startServer({single: true, now: () => Date.parse(T) + 60_000, dir: before.dataDir});
  assert.equal(await first.web.tick(), 2);
  assert.equal(await first.web.tick(), 0, 'a start happens once');
  await first.close({keep: true});
  const path = join(first.dataDir, 'tools', createHash('sha256').update('local').digest('hex') + '.json'), record = JSON.parse(readFileSync(path, 'utf8'));
  for (const r of record.runs) { r.run.status = 'running'; r.run.steps[0].status = 'running'; r.endedAt = null; }
  for (const w of record.workflows) w.schedule = null;
  writeFileSync(path, JSON.stringify(record));
  const {s, c: again} = await open(t, {dir: first.dataDir});
  assert.equal(await s.web.tick(), 1);
  assert.deepEqual((await runs(again)).map(r => [r.name, r.status, r.reason]).sort(), [['bir', 'completed', null], ['iki', 'stopped', 'server_was_off']]);
});
test('RC113: files and other workflows start work; loops are refused; holding everything holds everything', async t => {
  const {s, c} = await open(t), id = await save(c, {name: 'Dosya', inputs: ['ad'], steps: [{id: 'oku', tool: 'file_read', input: {name: '{{input.ad}}'}}]}), next = await save(c, count), folder = join(s.dataDir, 'files', createHash('sha256').update('local').digest('hex'));
  const drop = (name, text, age = 60) => { mkdirSync(folder, {recursive: true}); writeFileSync(join(folder, name), text); const at = new Date(Date.now() - age * 1000); utimesSync(join(folder, name), at, at); };
  drop('eski.csv', 'eski');
  assert.equal((await c.put(`/api/workflows/${id}/schedule`, {schedule: {event: 'file', match: '*.csv', into: 'yok'}})).body.error, 'invalid_workflow_input');
  await c.put(`/api/workflows/${id}/schedule`, {schedule: {event: 'file', match: '*.csv', into: 'ad'}});
  await c.put(`/api/workflows/${next}/schedule`, {schedule: {event: 'flow', after: id, on: 'completed', into: 'm'}});
  assert.equal((await c.put(`/api/workflows/${id}/schedule`, {schedule: {event: 'flow', after: next, on: 'completed'}, inputs: {ad: 'x'}})).body.error, 'schedule_cycle');
  assert.equal((await c.put(`/api/workflows/${id}/schedule`, {schedule: {event: 'flow', after: id, on: 'completed'}, inputs: {ad: 'x'}})).body.error, 'schedule_cycle');
  assert.equal(await s.web.tick(), 0, 'a file from before does not count');
  drop('yeni.csv', 'yeni içerik');
  drop('yarım.csv', 'yar', 0);
  drop('not.txt', 'x');
  await c.put('/api/automation', {paused: true});
  assert.equal(await s.web.tick(), 0);
  await c.put('/api/automation', {paused: false});
  assert.equal(await s.web.tick(), 1);
  assert.equal(await s.web.tick(), 1);
  assert.equal(await s.web.tick(), 0);
  const [second, one] = await runs(c);
  assert.deepEqual([one.name, one.cause, second.name, second.cause, second.status], ['Dosya', 'yeni.csv', 'Say', 'Dosya', 'completed']);
  assert.match((await c.get('/api/runs/' + second.id)).body.steps[0].text, /yeni içerik|\d/);
  await c.put(`/api/workflows/${id}/schedule`, {paused: true});
  drop('yeni.csv', 'değişti', 30);
  assert.equal(await s.web.tick(), 0);
  await c.delete('/api/workflows/' + id);
  assert.equal((await c.get('/api/tools')).body.workflows[0].schedule, null);
});
test('RC113: what is written for systemd, launchd and the Task Scheduler is exact, whatever the path holds', () => {
  const spec = {node: '/opt/n o"de/$x/%h/node', args: ['/a & <b>/server.mjs', '--port', '3000'], label: 'com.sumai.agent.x', autostart: true};
  assert.ok(systemdUnit(spec).includes('ExecStart="/opt/n o\\"de/$$x/%%h/node" "/a & <b>/server.mjs" "--port" "3000"\n'));
  assert.ok(launchAgent(spec).includes('<string>/a &amp; &lt;b&gt;/server.mjs</string>') && launchAgent(spec).includes('KeepAlive'));
  assert.ok(!launchAgent({...spec, autostart: false}).includes('KeepAlive'));
  const task = windowsTask({...spec, node: 'C:\\Program Files\\node.exe', args: ['C:\\a b\\'], user: 'PC\\Ayşe & Co', autostart: false});
  assert.ok(task.includes('--headless &quot;C:\\Program Files\\node.exe&quot; &quot;C:\\a b\\\\&quot;<') && task.includes('<Enabled>false</Enabled><UserId>PC\\Ayşe &amp; Co</UserId>'));
  assert.ok(![systemdUnit(spec), launchAgent(spec), task].some(x => /HighestAvailable|sudo|User=/i.test(x)));
});
test('RC113: installing, changing and removing the service (FAKE system commands)', async t => {
  for (const platform of ['linux', 'darwin', 'win32']) {
    const home = mkdtempSync(join(tmpdir(), 'sumai-home-')), calls = [], state = {broken: false, task: null}, dir = join(home, 'veri');
    t.after(() => rmSync(home, {recursive: true, force: true}));
    const run = async (command, args) => {
      calls.push([command, ...args].join(' '));
      if (state.broken && /restart|bootstrap|\/create/.test(args.join(' '))) return {ok: false, out: ''};
      if (args[0] === '/create') state.task = readFileSync(args[4], 'utf16le');
      if (args[0] === '/delete') state.task = null;
      if (args[0] === '/query') return {ok: state.task !== null, out: state.task ?? ''};
      return {ok: args[0] !== 'print', out: ''};
    };
    const service = backgroundService({config: loadConfig({SUMAI_DATA_DIR: dir}), platform, home, run}), on = async () => { const s = await service.status(); return [s.supported, s.installed]; };
    assert.deepEqual(await on(), [true, false]);
    await service.install({autostart: true});
    await service.install({autostart: false});
    assert.deepEqual(await on(), [true, true]);
    if (platform !== 'linux') assert.equal((await service.status()).autostart, false);
    calls.length = 0;
    await service.start();
    // Never a plain start, which the system ignores while the old process is on its way out.
    assert.match(calls.join('\n'), {linux: /--user restart /, darwin: /bootstrap/, win32: /\/end [^]*\/run /}[platform]);
    await service.unregister();
    assert.deepEqual([await on(), existsSync(service.file)], [[true, false], false]);
    state.broken = true;
    await assert.rejects(service.install({autostart: true}), {code: 'service_failed'});
    assert.deepEqual(await on(), [true, false], 'a failed installation leaves nothing');
    // From inside the service: nothing that would end this process before it answered.
    calls.length = 0;
    await backgroundService({config: loadConfig({SUMAI_DATA_DIR: dir}), platform, home, run, self: true}).unregister();
    assert.ok(!calls.some(x => /\bstop\b|bootout|\/end/.test(x)), calls.join('\n'));
  }
  const {s, c} = await open(t);
  assert.equal((await c.put('/api/background', {autostart: 'yes'})).status, 400);
  assert.equal((await c.post('/api/background/stop')).body.error, 'service_not_running');
  assert.equal((await fetch(s.base + '/api/background')).status, 401);
  const shared = await startServer();
  t.after(() => shared.close());
  assert.equal((await shared.client('ayse').get('/api/background')).body.error, 'service_single_user');
});
test('RC115: macOS: a service that was just stopped starts at once, and a slow removal is waited for (FAKE launchd)', async t => {
  const home = mkdtempSync(join(tmpdir(), 'sumai-home-')), job = {loaded: false, leaving: 0, ran: false, running: false};
  t.after(() => rmSync(home, {recursive: true, force: true}));
  // As the real one: the old entry goes a little later than the answer says, a name is taken once, and an entry that has just run is held back.
  const run = async (_command, [what, , file]) => {
    if (what === 'print') { if (job.leaving && !--job.leaving) job.loaded = false; return {ok: job.loaded, out: ''}; }
    if (what === 'bootout') { Object.assign(job, {leaving: 3, running: false}); return {ok: true, out: ''}; }
    if (what === 'bootstrap') { if (job.loaded) return {ok: false, out: ''}; job.loaded = true; job.ran = job.running = readFileSync(file, 'utf8').includes('<key>RunAtLoad</key><true/>'); return {ok: true, out: ''}; }
    if (job.ran || job.leaving) return {ok: false, out: ''};
    job.ran = job.running = true;
    return {ok: true, out: ''};
  };
  const service = backgroundService({config: loadConfig({SUMAI_DATA_DIR: join(home, 'veri')}), platform: 'darwin', home, run});
  for (const autostart of [true, false]) {
    await service.install({autostart});
    assert.ok(job.running);
    job.running = false;
    await service.start();
    assert.ok(job.running, 'started again: ' + autostart);
  }
});
test('RC113: one process per data folder; the service waits, takes over, tells no token and ends on request', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sumai-serv-')), let_go = await holdData(dir), port = 20_000 + Math.floor(Math.random() * 20_000);
  t.after(() => rmSync(dir, {recursive: true, force: true, maxRetries: 10}));
  assert.equal(await holdData(dir), null);
  const root = join(import.meta.dirname, '..', '..'), begin = args => { const p = spawn(process.execPath, [join(root, 'server.mjs'), ...args], {env: {...process.env, SUMAI_DATA_DIR: dir, PORT: String(port)}}); let out = ''; for (const x of [p.stdout, p.stderr]) x.on('data', d => { out += d; }); t.after(() => p.kill('SIGKILL')); return {p, text: () => out, ended: new Promise(ok => { p.on('close', ok); })}; };
  const window = begin([]);
  assert.equal(await window.ended, 1);
  assert.match(window.text(), /data_in_use/);
  const service = begin(['--service', '--data', dir, '--port', String(port)]), log = () => existsSync(join(dir, 'service.log')) ? readFileSync(join(dir, 'service.log'), 'utf8') : '';
  const until = async f => { for (let i = 0; i < 200 && !await f(); i++) await new Promise(ok => { setTimeout(ok, 100); }); assert.ok(await f(), log() + service.text()); };
  await until(() => log().includes('waiting'));
  await let_go();
  await until(() => log().includes('started'));
  const token = readFileSync(join(dir, 'access-token'), 'utf8').trim(), headers = {Authorization: 'Bearer ' + token};
  assert.equal((await (await fetch(`http://127.0.0.1:${port}/api/background`, {headers})).json()).self, true);
  assert.ok(!(log() + service.text()).includes(token));
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/background/stop`, {method: 'POST', headers})).status, 200);
  assert.equal(await service.ended, 0);
  // A process that was killed leaves no lock behind.
  const second = begin(['--service', '--data', dir, '--port', String(port)]);
  await until(() => log().split('"started"').length === 3);
  second.p.kill('SIGKILL');
  await second.ended;
  const free = await holdData(dir);
  assert.ok(free);
  await free();
});
test('RC115: a run that is just being started is never shown as stopped and cannot be started a second time', async t => {
  let clock = Date.parse('2026-12-29T10:00:00Z');
  const s = await startServer({now: () => clock}), c = s.client('x');
  t.after(() => s.close());
  const {id} = (await c.post('/api/workflows', {name: 'w', steps: [{id: 'a', tool: 'calculate', input: {expression: '6*7'}}]})).body;
  await c.put(`/api/workflows/${id}/schedule`, {schedule: {every: 'hour', at: '00:30', timeZone: 'UTC'}});
  const seen = new Set(), second = new Set();
  for (let i = 0; i < 25; i++) {
    clock += 3600_000;
    let busy = true;
    const work = s.web.tick().finally(() => { busy = false; });
    while (busy) {
      const [run] = (await c.get('/api/tools')).body.runs;
      if (run?.active) second.add((await c.post(`/api/runs/${run.id}/retry`)).status);
      if (run) seen.add(run.status);
    }
    await work;
  }
  assert.ok(!seen.has('stopped'), [...seen].join());
  assert.ok([...second].every(x => x === 409), [...second].join());
  assert.ok((await c.get('/api/tools')).body.runs.every(r => r.status === 'completed'));
});

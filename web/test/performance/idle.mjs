// What the background service uses while nothing is due: processor time and memory of the real process
// with ten timetables (one of them watching the work folder). Reads /proc, so Linux only.
//   node test/performance/idle.mjs [seconds]
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync, mkdtempSync, rmSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

assert.equal(process.platform, 'linux', 'this measurement reads /proc');
const seconds = Number(process.argv[2] ?? 60), data = mkdtempSync(join(tmpdir(), 'sumai-idle-')), probe = createServer();
assert.ok(seconds >= 30 && seconds <= 86_400, 'from 30 seconds');
await new Promise(r => { probe.listen(0, '127.0.0.1', () => r()); });
const {port} = /** @type {import('node:net').AddressInfo} */ (probe.address());
await new Promise(r => { probe.close(() => r()); });
const child = spawn(process.execPath, ['server.mjs', '--service', '--data', data, '--port', String(port)], {cwd: resolve(import.meta.dirname, '../..'), env: {PATH: process.env.PATH, HOST: '127.0.0.1', SUMAI_LOCAL_TOOLS: 'on'}, stdio: 'inherit'});
const base = `http://127.0.0.1:${port}`, used = () => { const f = readFileSync(`/proc/${child.pid}/stat`, 'utf8').split(') ')[1].split(' '); return (Number(f[11]) + Number(f[12])) * 10; }, rss = () => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))?.[1]) / 1024;
const wait = (/** @type {number} */ ms) => new Promise(r => { setTimeout(r, ms); });
try {
  for (let i = 0; ; i++) { try { await (await fetch(base + '/healthz')).text(); break; } catch (e) { if (i > 100) throw e; await wait(100); } }
  const token = readFileSync(join(data, 'access-token'), 'utf8').trim();
  const send = async (/** @type {string} */ method, /** @type {string} */ path, /** @type {any} */ body) => { const r = await fetch(base + path, {method, headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: JSON.stringify(body)}), x = await r.json(); assert.equal(r.status, 200, JSON.stringify(x)); return x; };
  for (let i = 0; i < 10; i++) {
    const {id} = await send('POST', '/api/workflows', {name: 'Akış ' + i, steps: [{id: 'a', tool: 'text', input: {text: 'x'}}]});
    await send('PUT', `/api/workflows/${id}/schedule`, {schedule: i ? {every: 'day', at: new Date(Date.now() - 3600_000).toISOString().slice(11, 16), timeZone: 'UTC'} : {event: 'file', match: '*.txt'}});
  }
  await wait(5000);
  const cpu = used(), before = rss();
  await wait(seconds * 1000);
  const ms = used() - cpu;
  console.log(JSON.stringify({seconds, cpuMs: ms, cpuPercent: +(ms / seconds / 10).toFixed(3), rssMiB: [before, rss()].map(Math.round)}));
  assert.ok(ms / seconds / 10 < 1, 'an idle service uses less than one percent of a processor');
} finally { const gone = new Promise(r => { child.once('exit', r); }); child.kill('SIGTERM'); await gone; rmSync(data, {recursive: true, force: true}); }

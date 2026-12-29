// The REAL background service of this system: installed, started, asked, a timed job carried out,
// stopped and removed. It changes the account it runs in, so it runs only when asked to by name:
// SUMAI_REAL_SERVICE=1. Needs `npm ci` to have been run.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

if (process.env.SUMAI_REAL_SERVICE !== '1') { console.log('not run: this installs a service for the current user; set SUMAI_REAL_SERVICE=1 to allow it'); process.exit(0); }
const web = join(import.meta.dirname, '..', '..'), dir = mkdtempSync(join(tmpdir(), 'sumai servis çğ ')), port = await new Promise(ok => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const env = {...process.env, SUMAI_DATA_DIR: dir, PORT: String(port)}, wait = ms => new Promise(ok => { setTimeout(ok, ms); });
const command = (...args) => { const r = spawnSync(process.execPath, [join(web, 'scripts', 'service.mjs'), ...args], {env, encoding: 'utf8', timeout: 60_000}); console.log(`service ${args.join(' ')}: ${r.stdout.trim()}${r.stderr}`); assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout; };
const ask = async (path, options = {}) => { const token = readFileSync(join(dir, 'access-token'), 'utf8').trim(), r = await fetch(`http://127.0.0.1:${port}/api${path}`, {...options, headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}}); return r.json(); };
const up = async () => { for (let i = 0; i < 150; i++) { if (existsSync(join(dir, 'access-token')) && (await ask('/background').catch(() => null))?.self) return; await wait(200); } assert.fail('the service did not answer: ' + (existsSync(join(dir, 'service.log')) ? readFileSync(join(dir, 'service.log'), 'utf8') : 'no log')); };
const down = async () => { for (let i = 0; i < 100; i++) { if (!await fetch(`http://127.0.0.1:${port}/healthz`).then(() => true, () => false)) return; await wait(200); } assert.fail('the service still answers'); };
try {
  assert.match(command('install'), /kurulu \(.*kendiliğinden başlar/);
  await up();
  const made = await ask('/workflows', {method: 'POST', body: JSON.stringify({name: 'Deneme', steps: [{id: 'a', tool: 'calculate', input: {expression: '6*7'}}]})});
  await ask(`/workflows/${made.id}/schedule`, {method: 'PUT', body: JSON.stringify({schedule: {event: 'start'}})});
  assert.match(command('install', '--no-autostart'), /başlamaz/);
  await up();
  for (let i = 0; i < 50; i++) { const {runs} = await ask('/tools'); if (runs.length && !runs[0].active) break; await wait(200); }
  assert.deepEqual((await ask('/tools')).runs.map(r => [r.by, r.status]), [['schedule', 'completed']]);
  command('stop');
  await down();
  command('start');
  await up();
  // Already at work: a second start leaves the same process running.
  const {startedAt} = await ask('/background');
  command('start');
  assert.equal((await ask('/background')).startedAt, startedAt);
  // From the page itself, which this very service serves.
  assert.equal((await ask('/background', {method: 'DELETE'})).ending, true);
  await down();
  assert.match(command('status'), /kurulu değil/);
  command('install');
  await up();
  command('uninstall');
  await down();
  assert.match(command('status'), /kurulu değil/);
  console.log('the real service of ' + process.platform + ' works');
} finally {
  spawnSync(process.execPath, [join(web, 'scripts', 'service.mjs'), 'uninstall'], {env, timeout: 60_000});
  await down().catch(() => {});
  rmSync(dir, {recursive: true, force: true, maxRetries: 20, retryDelay: 200});
}

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const run = env => spawn(process.execPath, ['server.mjs'], {cwd: root, env: {PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: '0', HOST: '127.0.0.1', ...env}});

test('npm start prints a working link, serves the site in production mode and stops cleanly', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sumai-start-')), child = run({NODE_ENV: 'production', SUMAI_DATA_DIR: dir});
  t.after(() => { child.kill('SIGKILL'); rmSync(dir, {recursive: true, force: true}); });
  let out = '', errors = '';
  child.stderr.on('data', d => { errors += d; });
  child.stdout.on('data', d => { out += d; });
  while (!out.includes('#token=')) { assert.equal(child.exitCode, null, errors); await new Promise(r => setTimeout(r, 20)); }
  const {url} = JSON.parse(out.split('\n').find(l => l.includes('"started"')));
  assert.deepEqual(await (await fetch(url + '/healthz')).json(), {status: 'ok', engine: '1.0-rc103'});
  assert.match(await (await fetch(url + '/')).text(), /SumAI/);
  assert.equal((await fetch(url + '/api/me')).status, 401);
  const link = /Open (http:\S+)\/#token=(\S+)/.exec(out);
  assert.equal((await fetch(link[1] + '/api/me', {headers: {Authorization: 'Bearer ' + link[2]}})).status, 200);
  assert.ok(!out.split('\n').filter(l => l.startsWith('{')).join().includes(link[2]), 'the token is not in the structured log');
  if (process.platform === 'win32') return; // Windows ends a process at once; there is no SIGTERM to handle.
  child.kill('SIGTERM');
  const [code] = await once(child, 'exit');
  assert.equal(code, 0);
  assert.equal(errors, '');
});
test('an unsafe configuration does not start', async () => {
  const child = run({HOST: '0.0.0.0'}), [code] = await once(child, 'exit');
  assert.equal(code, 1);
});
test('the launcher prepares an encrypted setup once and starts the app', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sumai-launch-')), web = join(dir, 'web');
  t.after(() => rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));
  for (const name of ['src', 'public', 'config', 'scripts', 'server.mjs', 'package.json', 'package-lock.json']) cpSync(join(root, name), join(web, name), {recursive: true});
  cpSync(join(root, '../package'), join(dir, 'package'), {recursive: true});
  // Packages count as installed, so the test needs no network.
  mkdirSync(join(web, 'node_modules'));
  writeFileSync(join(web, 'node_modules/.sumai-lock'), readFileSync(join(root, 'package-lock.json')));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'junction');
  const launch = async () => {
    const child = spawn(process.execPath, ['scripts/launch.mjs'], {cwd: web, env: {PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: '0', SUMAI_NO_BROWSER: '1'}});
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    while (!out.includes('SumAI Agent açık')) { assert.equal(child.exitCode, null, out); await new Promise(r => setTimeout(r, 20)); }
    const [, base, token] = /Open (http:\S+)\/#token=(\S+)/.exec(out);
    const me = await (await fetch(base + '/api/me', {headers: {Authorization: 'Bearer ' + token}})).json();
    // Windows ends only the launcher itself, so its server is stopped by process tree.
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f']);
    else child.kill('SIGTERM');
    await once(child, 'exit');
    assert.match(out, /"keyStorage":"encrypted"/);
    return {me, env: readFileSync(join(web, '.env'), 'utf8')};
  };
  const first = await launch(), second = await launch();
  assert.equal(first.me.user, 'local');
  assert.equal(second.env, first.env, 'an existing .env is never replaced');
  if (process.platform !== 'win32') assert.equal(statSync(join(web, '.env')).mode & 0o777, 0o600);
});

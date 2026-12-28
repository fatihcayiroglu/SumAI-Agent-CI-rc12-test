import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {startServer} from '../helpers/server.mjs';
import {buildId, findRunning} from '../../src/instance.mjs';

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
/** Runs a script to its end without a browser. */
const script = (file, args = [], env = {}, cwd = root) => new Promise(resolve => {
  const child = spawn(process.execPath, [join(cwd, 'scripts', file), ...args], {cwd, env: {PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, SUMAI_NO_BROWSER: '1', ...env}});
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  child.on('close', code => resolve({code, out}));
});
test('a second start opens the running app; another program on the port is never trusted', async t => {
  const s = await startServer({single: true}), port = new URL(s.base).port, env = {PORT: port, SUMAI_DATA_DIR: s.dataDir};
  t.after(() => s.close());
  const again = await script('launch.mjs', [], env);
  assert.equal(again.code, 0, again.out);
  assert.ok(again.out.includes(`Open http://127.0.0.1:${port}/#token=${s.web.localToken}`));
  assert.equal((await script('update.mjs', [], env)).code, 1, 'no update while the app is open');
  assert.deepEqual(await findRunning({port: Number(port), token: s.web.localToken}), {state: 'mine', build: buildId()});
  assert.deepEqual(await findRunning({port: Number(port), token: 'x'.repeat(43)}), {state: 'other'});
  assert.equal((await fetch(s.base + '/instance?nonce=kisa')).status, 404);
  // A program that passes the question on to the real app, which runs on another port.
  const relay = createServer((req, res) => { fetch(s.base + req.url).then(r => r.text()).then(text => res.end(text)); });
  await new Promise(resolve => relay.listen(0, '127.0.0.1', resolve));
  t.after(() => relay.close());
  assert.deepEqual(await findRunning({port: relay.address().port, token: s.web.localToken}), {state: 'other'});
  // A program that copies the shape of the reply but does not hold the token.
  const seen = [], fake = createServer((req, res) => { seen.push(req.url + JSON.stringify(req.headers)); res.end(JSON.stringify({build: buildId(), proof: 'A'.repeat(43)})); });
  await new Promise(resolve => fake.listen(0, '127.0.0.1', resolve));
  t.after(() => fake.close());
  const refused = await script('launch.mjs', [], {...env, PORT: String(fake.address().port)});
  assert.equal(refused.code, 1);
  assert.match(refused.out, /başka bir program/);
  assert.ok(seen.length && !seen.join().includes(s.web.localToken) && !refused.out.includes(s.web.localToken), 'the token is not shown to it');
});
test('an update moves keys and data into a fresh copy and never overwrites a used one', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sumai-update-')), old = join(dir, 'eski kopya', 'web'), fresh = join(dir, 'yeni', 'web');
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  for (const name of ['src', 'scripts', 'server.mjs']) cpSync(join(root, name), join(fresh, name), {recursive: true});
  mkdirSync(join(old, 'data/users'), {recursive: true});
  for (const [name, text] of [['server.mjs', ''], ['.env', 'SUMAI_VAULT_KEY=x\n'], ['data/access-token', 'eski'], ['data/users/a.json', '{}']]) writeFileSync(join(old, name), text);
  const env = {PORT: '0'};
  assert.equal((await script('update.mjs', [join(dir, 'yok')], env, fresh)).code, 1);
  const moved = await script('update.mjs', [old], env, fresh);
  assert.equal(moved.code, 0, moved.out);
  for (const name of ['.env', 'data/access-token', 'data/users/a.json']) assert.equal(readFileSync(join(fresh, name), 'utf8'), readFileSync(join(old, name), 'utf8'));
  assert.ok(!moved.out.includes('SUMAI_VAULT_KEY'));
  writeFileSync(join(fresh, 'data/access-token'), 'yeni');
  assert.equal((await script('update.mjs', [old], env, fresh)).code, 1);
  assert.equal(readFileSync(join(fresh, 'data/access-token'), 'utf8'), 'yeni');
});
test('an update through git fast-forwards and refuses local changes', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sumai-git-')), source = join(dir, 'source'), copy = join(dir, 'copy');
  t.after(() => rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));
  const git = (cwd, ...args) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {cwd, encoding: 'utf8'}); assert.equal(r.status, 0, r.stderr); };
  for (const name of ['src', 'scripts', 'server.mjs']) cpSync(join(root, name), join(source, 'web', name), {recursive: true});
  git(source, 'init', '-q');
  git(source, 'add', '.');
  git(source, 'commit', '-qm', 'one');
  git(dir, 'clone', '-q', source, copy);
  git(copy, 'config', 'core.autocrlf', 'false');
  writeFileSync(join(source, 'web/yeni.txt'), 'yeni');
  git(source, 'add', '.');
  git(source, 'commit', '-qm', 'two');
  const web = join(copy, 'web'), env = {PORT: '0', HOME: dir, USERPROFILE: dir};
  const server = readFileSync(join(web, 'server.mjs'), 'utf8');
  writeFileSync(join(web, 'server.mjs'), server + '//');
  assert.equal((await script('update.mjs', [], env, web)).code, 1);
  writeFileSync(join(web, 'server.mjs'), server);
  const done = await script('update.mjs', [], env, web);
  assert.equal(done.code, 0, done.out);
  assert.ok(existsSync(join(web, 'yeni.txt')));
  assert.match((await script('update.mjs', [], env, web)).out, /en güncel/);
});

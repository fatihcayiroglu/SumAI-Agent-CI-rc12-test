// The way a new user starts: a fresh copy in a folder with spaces and Turkish letters, the
// platform's own double-click file, a real package installation. Then a second double-click, a
// restart and an unfinished installation. Needs network access for `npm ci`.
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const repository = fileURLToPath(new URL('../../..', import.meta.url)), windows = process.platform === 'win32';
const dir = mkdtempSync(join(tmpdir(), 'sumai-first-')), copy = join(dir, 'Yeni Klasör (1) çğış'), web = join(copy, 'web');
for (const name of spawnSync('git', ['ls-files', '-z', '-co', '--exclude-standard', 'web', 'package'], {cwd: repository, encoding: 'utf8', maxBuffer: 1 << 26}).stdout.split('\0').filter(f => f && existsSync(join(repository, f)))) {
  mkdirSync(dirname(join(copy, name)), {recursive: true});
  cpSync(join(repository, name), join(copy, name));
}
const probe = createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const {port} = probe.address();
probe.close();
await once(probe, 'close');

const env = {...process.env, PORT: String(port), SUMAI_NO_BROWSER: '1'};
const open = () => {
  const child = windows ? spawn('cmd.exe', ['/d', '/s', '/c', '""' + join(web, 'SumAI-Agent.cmd') + '""'], {env, cwd: dir, windowsVerbatimArguments: true}) : spawn('/bin/sh', [join(web, 'SumAI-Agent.command')], {env, cwd: dir});
  child.stdin.end();
  const run = {child, out: '', closed: once(child, 'close')};
  for (const stream of [child.stdout, child.stderr]) stream.on('data', d => { run.out += d; });
  return run;
};
const started = async run => {
  while (!run.out.includes('SumAI Agent açık.')) { assert.equal(run.child.exitCode, null, run.out); await new Promise(r => setTimeout(r, 50)); }
  return /Open (http:\S+)\/#token=(\S+)/.exec(run.out).slice(1);
};
const close = async run => {
  if (windows) spawnSync('taskkill', ['/pid', String(run.child.pid), '/t', '/f']); else run.child.kill('SIGTERM');
  await run.closed;
};
const me = async ([base, token]) => (await fetch(base + '/api/me', {headers: {Authorization: 'Bearer ' + token}})).json();
try {
  const first = open(), [base, token] = await started(first);
  assert.match(first.out, /İlk hazırlık/);
  assert.match(await (await fetch(base)).text(), /SumAI Agent/);
  const key = 'sk-test-openai-000111222';
  assert.equal((await fetch(base + '/api/keys/openai', {method: 'PUT', headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: JSON.stringify({key})})).status, 200);
  console.log('first start: packages installed, page served');
  const again = open();
  const [code] = await again.closed;
  assert.equal(code, 0, again.out);
  assert.ok(again.out.includes(`zaten açık`) && again.out.includes(token));
  console.log('second double-click: the running app is opened');
  await close(first);

  const restarted = open(), link = await started(restarted);
  assert.ok(!/hazırlık|kuruluyor/.test(restarted.out), 'nothing is installed again');
  assert.equal(link[1], token);
  assert.equal((await me(link)).providers.find(p => p.id === 'openai').key, 'user', 'the saved key is still there');
  assert.ok(!restarted.out.includes(key));
  await close(restarted);
  console.log('restart: same address, saved key kept');

  // An update that brings new packages, or an installation that was cut off.
  writeFileSync(join(web, 'node_modules/.sumai-lock'), 'old');
  rmSync(join(web, 'node_modules/express'), {recursive: true});
  const updated = open(), after = await started(updated);
  assert.match(updated.out, /Yeni sürümün paketleri/);
  assert.equal((await me(after)).providers.find(p => p.id === 'openai').key, 'user');
  assert.ok(readFileSync(join(web, 'node_modules/.sumai-lock')).equals(readFileSync(join(web, 'package-lock.json'))));
  await close(updated);
  console.log(`update: packages renewed, settings kept (${process.platform}, Node ${process.versions.node})`);
} finally { rmSync(dir, {recursive: true, force: true, maxRetries: 10, retryDelay: 300}); }

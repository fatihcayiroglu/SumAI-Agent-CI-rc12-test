// @ts-check
// Opens SumAI Agent with one double-click (SumAI-Agent.cmd / .command) or `npm run app`:
// installs what is missing, keeps API keys encrypted between starts, opens the browser.
import {spawn, spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), windows = process.platform === 'win32';
const stop = (/** @type {string} */ message) => { console.error('\n' + message); process.exit(1); };

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) stop(`Node.js 22.13 veya üstü gerekli (kurulu olan: ${process.versions.node}). https://nodejs.org`);

// A copy of the lock file marks the version of the installed packages.
const lock = readFileSync(join(root, 'package-lock.json')), mark = join(root, 'node_modules', '.sumai-lock');
if (!existsSync(mark) || !readFileSync(mark).equals(lock)) {
  console.log('İlk hazırlık yapılıyor, birkaç dakika sürebilir...');
  const done = spawnSync(windows ? 'npm.cmd ci --omit=dev --no-fund --no-audit' : 'npm', windows ? [] : ['ci', '--omit=dev', '--no-fund', '--no-audit'], {cwd: root, stdio: 'inherit', shell: windows});
  if (done.status !== 0) stop('Paketler kurulamadı. İnternet bağlantını kontrol edip yeniden dene.');
  writeFileSync(mark, lock);
}

try {
  writeFileSync(join(root, '.env'), `# Encrypts the API keys saved in the page. Do not share this file.\nSUMAI_VAULT_KEY=${randomBytes(32).toString('base64')}\n`, {flag: 'wx', mode: 0o600});
} catch (error) {
  if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EEXIST') throw error;
}

const server = spawn(process.execPath, ['server.mjs'], {cwd: root, stdio: ['ignore', 'pipe', 'pipe']});
let out = '', opened = false;
server.stderr.on('data', data => {
  process.stderr.write(data);
  if (String(data).includes('EADDRINUSE')) console.error('\nBu port kullanımda. SumAI Agent zaten açıksa o pencereyi kullan; değilse web/.env dosyasına PORT=3001 yaz.');
});
server.stdout.on('data', data => {
  process.stdout.write(data);
  if (opened) return;
  const link = /^Open (http:\/\/\S+)\r?$/m.exec(out += data)?.[1];
  if (!link) return;
  opened = true;
  console.log('\nSumAI Agent açık. Kapatmak için bu pencereyi kapat veya Ctrl+C’ye bas.');
  if (process.env.SUMAI_NO_BROWSER) return;
  // The link holds only [A-Za-z0-9_-] after #token=, and no shell is involved.
  const [command, ...args] = windows ? ['rundll32', 'url.dll,FileProtocolHandler', link] : [process.platform === 'darwin' ? 'open' : 'xdg-open', link];
  const manual = () => console.log('Tarayıcı açılmadı; yukarıdaki “Open” bağlantısını kopyala.');
  spawn(command, args, {stdio: 'ignore'}).on('error', manual).on('exit', code => { if (code) manual(); });
});
for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])) process.on(signal, () => server.kill('SIGTERM'));
server.on('exit', code => { process.exitCode = code ?? 0; });

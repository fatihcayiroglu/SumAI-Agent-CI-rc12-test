// @ts-check
// Opens SumAI Agent with one double-click (SumAI-Agent.cmd / .command) or `npm run app`:
// installs what is missing, keeps API keys encrypted between starts, opens the browser.
import {spawn, spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) { console.error(`\nNode.js 22.13 veya üstü gerekli (kurulu olan: ${process.versions.node}). https://nodejs.org`); process.exit(1); }
const {root, windows, stop, settings, running} = await import('./setup.mjs');
const {buildId} = await import('../src/instance.mjs');

/** @param {string} link */
function openBrowser(link) {
  if (process.env.SUMAI_NO_BROWSER) return;
  // The link holds only [A-Za-z0-9_-] after #token=, and no shell is involved.
  const [command, ...args] = windows ? ['rundll32', 'url.dll,FileProtocolHandler', link] : [process.platform === 'darwin' ? 'open' : 'xdg-open', link];
  const manual = () => console.log('Tarayıcı açılmadı; yukarıdaki “Open” bağlantısını kopyala.');
  spawn(command, args, {stdio: 'ignore'}).on('error', manual).on('exit', code => { if (code) manual(); });
}

// A second double-click opens the running app instead of failing on the busy port. The packages
// are left alone until then, because the running copy is using them.
const now = settings(), found = await running(now);
if (found.state === 'mine') {
  if (found.build !== buildId()) stop('SumAI Agent’ın önceki sürümü hâlâ açık. Onun penceresini kapat, sonra yeniden dene.');
  const link = `http://127.0.0.1:${now.port}/#token=${now.token}`;
  console.log(`SumAI Agent zaten açık.\nOpen ${link}`);
  openBrowser(link);
} else if (found.state === 'other') {
  stop(`${now.port} numaralı portu başka bir program kullanıyor. O programı kapat veya web/.env dosyasına PORT=${now.port === 3001 ? 3002 : 3001} yazıp yeniden dene.`);
} else {
  // A copy of the lock file marks the version of the installed packages.
  const lock = readFileSync(join(root, 'package-lock.json')), mark = join(root, 'node_modules', '.sumai-lock');
  if (!existsSync(mark) || !readFileSync(mark).equals(lock)) {
    console.log(existsSync(mark) ? 'Yeni sürümün paketleri kuruluyor...' : 'İlk hazırlık yapılıyor, birkaç dakika sürebilir...');
    const done = spawnSync(windows ? 'npm.cmd ci --omit=dev --no-fund --no-audit' : 'npm', windows ? [] : ['ci', '--omit=dev', '--no-fund', '--no-audit'], {cwd: root, stdio: 'inherit', shell: windows});
    if (done.status !== 0) stop('Paketler kurulamadı. İnternet bağlantını kontrol edip yeniden dene; ayarların ve anahtarların yerinde duruyor.');
    writeFileSync(mark, lock);
  }
  try {
    writeFileSync(join(root, '.env'), `# Encrypts the API keys saved in the page. Do not share this file.\nSUMAI_VAULT_KEY=${randomBytes(32).toString('base64')}\n`, {flag: 'wx', mode: 0o600});
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EEXIST') throw error;
  }

  const server = spawn(process.execPath, ['server.mjs'], {cwd: root, stdio: ['ignore', 'pipe', 'pipe']});
  let out = '', opened = false, stopping = false;
  server.stderr.on('data', data => { process.stderr.write(data); });
  server.stdout.on('data', data => {
    process.stdout.write(data);
    if (opened) return;
    const link = /^Open (http:\/\/\S+)\r?$/m.exec(out += data)?.[1];
    // With several users there is no single link to open.
    if (!link && !(now.shared && out.includes('"started"'))) return;
    opened = true;
    console.log('\nSumAI Agent açık. Kapatmak için bu pencereyi kapat veya Ctrl+C’ye bas.');
    if (link) openBrowser(link);
  });
  for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])) process.on(signal, () => { stopping = true; server.kill('SIGTERM'); });
  server.on('exit', code => {
    if (!stopping && code !== 0) console.error(opened ? '\nSumAI Agent beklenmedik biçimde kapandı. Yeniden başlatabilirsin; ayarların ve anahtarların yerinde duruyor.' : '\nSumAI Agent başlatılamadı. Yukarıdaki satır nedenini gösterir.');
    process.exitCode = stopping ? 0 : code ?? 1;
  });
}

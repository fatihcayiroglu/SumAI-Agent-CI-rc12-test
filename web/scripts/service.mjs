// @ts-check
// `npm run service -- install [--no-autostart] | uninstall | start | stop | status`
// Keeps SumAI Agent running without a window, for timed jobs. Nothing is deleted by uninstalling:
// keys, settings and results stay in the data folder.
import {randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {root, settings, stop, running} from './setup.mjs';
import {loadConfig} from '../src/config.mjs';
import {backgroundService} from '../src/background.mjs';

const [what = 'status', ...options] = process.argv.slice(2), now = settings();
/** Asks the running service to end by itself, so work in progress is written down first. */
async function endGently() {
  if ((await running(now)).state !== 'mine') return false;
  const r = await fetch(`http://127.0.0.1:${now.port}/api/background/stop`, {method: 'POST', headers: {Authorization: 'Bearer ' + now.token}, signal: AbortSignal.timeout(5000)}).catch(() => null);
  if (!r?.ok) return false;
  const {pid} = await r.json(), here = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  // It answers nobody a little before it is gone, and until then the system takes a new start for a running service.
  for (let i = 0; i < 100 && here(); i++) await new Promise(ok => { setTimeout(ok, 100); });
  return true;
}
/** Whether the service itself answers, and not a window of this program. */
async function atWork() {
  if ((await running(now)).state !== 'mine') return false;
  const r = await fetch(`http://127.0.0.1:${now.port}/api/background`, {headers: {Authorization: 'Bearer ' + now.token}, signal: AbortSignal.timeout(5000)}).then(x => x.json(), () => null);
  return r?.self === true;
}
const WORDS = {service_single_user: 'Birden çok kullanıcı tanımlı; arka plan servisi yalnızca tek kullanıcılı kurulumda vardır.', service_unsupported: 'Bu işletim sistemi desteklenmiyor.', service_no_systemd: 'Bu oturumda systemd kullanıcı servisi yok (ör. bazı WSL ve konteyner kurulumları).', service_failed: 'Sistem servisi kabul etmedi; hiçbir şey kurulmadı.', service_not_installed: 'Servis kurulu değil.'};
try {
  if (!['install', 'uninstall', 'start', 'stop', 'status'].includes(what) || options.some(o => o !== '--no-autostart')) stop('Kullanım: npm run service -- install [--no-autostart] | uninstall | start | stop | status');
  // Saved keys can only be opened after a restart when they are encrypted with a key that is kept.
  if (what === 'install') try { writeFileSync(join(root, '.env'), `# Encrypts the API keys saved in the page. Do not share this file.\nSUMAI_VAULT_KEY=${randomBytes(32).toString('base64')}\n`, {flag: 'wx', mode: 0o600}); settings(); } catch (e) { if (/** @type {any} */ (e).code !== 'EEXIST') throw e; }
  const service = backgroundService({config: loadConfig()});
  if (what === 'install') { await endGently(); await service.install({autostart: !options.length}); }
  if (what === 'uninstall') { await endGently(); await service.unregister(); }
  if (what === 'start' && !await atWork()) await service.start();
  if (what === 'stop' && !await endGently()) console.log('Çalışan bir servis bulunamadı.');
  const {log, ...s} = await service.status();
  if (!s.supported) console.log(WORDS[/** @type {'service_failed'} */ (s.reason)]);
  console.log(s.installed ? `Arka plan servisi kurulu (${s.kind}); oturum açılınca ${s.autostart ? 'kendiliğinden başlar' : 'başlamaz'}.` : 'Arka plan servisi kurulu değil.');
  if (what === 'status') for (const e of log.slice(0, 5)) console.log(`  ${e.at} ${e.event} ${e.code ?? ''}`);
} catch (e) { stop(WORDS[/** @type {'service_failed'} */ (/** @type {any} */ (e).code)] ?? String(/** @type {any} */ (e).message)); }

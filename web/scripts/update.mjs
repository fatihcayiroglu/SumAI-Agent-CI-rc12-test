// @ts-check
// `npm run update`                      gets the newest version when this copy came from git
// `npm run update -- <old web folder>`  brings keys, settings and measurements into a fresh download
// Packages are installed by the next start. Nothing is ever overwritten or deleted.
import {spawnSync} from 'node:child_process';
import {copyFileSync, cpSync, existsSync, mkdtempSync, renameSync, rmSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {root, stop, settings, running} from './setup.mjs';

if ((await running(settings())).state === 'mine') stop('SumAI Agent açık. Önce penceresini kapat (arka planda çalışıyorsa: npm run service -- stop), sonra yeniden dene.');
const from = process.argv[2];
if (from) {
  const old = resolve(from), isFolder = (/** @type {string} */ p) => existsSync(p) && statSync(p).isDirectory();
  if (old === resolve(root)) stop('Eski kopyanın web klasörünü yaz; bu klasör zaten yeni kopya.');
  if (!existsSync(join(old, 'server.mjs')) || !existsSync(join(old, '.env')) || !isFolder(join(old, 'data'))) stop('Burada kullanılmış bir SumAI Agent web klasörü yok: ' + old);
  if (existsSync(join(root, '.env')) || existsSync(join(root, 'data'))) stop('Bu kopya zaten kullanılmış; üzerine yazılmadı. Taşıma için yeni indirilen, hiç açılmamış bir kopya gerekir.');
  // Copied beside the target first, so an interrupted copy never looks like finished data.
  const temporary = mkdtempSync(join(root, '.moving-'));
  try {
    cpSync(join(old, 'data'), join(temporary, 'data'), {recursive: true, errorOnExist: true, filter: path => !path.endsWith('.tmp')});
    copyFileSync(join(old, '.env'), join(temporary, '.env'));
    renameSync(join(temporary, 'data'), join(root, 'data'));
    renameSync(join(temporary, '.env'), join(root, '.env'));
  } finally { rmSync(temporary, {recursive: true, force: true}); }
  console.log('Anahtarların, ayarların ve ölçümlerin taşındı. Eski klasör olduğu gibi duruyor; yenisinin çalıştığını görünce silebilirsin.');
} else {
  const git = (/** @type {string[]} */ ...args) => spawnSync('git', args, {cwd: root, encoding: 'utf8'});
  if (git('rev-parse', '--is-inside-work-tree').stdout?.trim() !== 'true') stop('Bu kopya ZIP olarak indirilmiş. Yeni ZIP’i ayrı bir klasöre aç, sonra yeni web klasöründe şunu çalıştır:\n  npm run update -- "ESKİ web KLASÖRÜ"');
  if (git('status', '--porcelain', '--untracked-files=no').stdout.trim()) stop('Program dosyalarında kaydedilmemiş değişiklik var; güncelleme yapılmadı.');
  const before = git('rev-parse', 'HEAD').stdout.trim(), pulled = spawnSync('git', ['pull', '--ff-only'], {cwd: root, stdio: 'inherit'});
  if (pulled.status !== 0) stop('Güncelleme alınamadı; mevcut sürüm değişmedi.');
  console.log(git('rev-parse', 'HEAD').stdout.trim() === before ? 'Zaten en güncel sürüm.' : 'Güncellendi. SumAI Agent’ı yeniden başlat.');
}

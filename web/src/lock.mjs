// @ts-check
// One running copy per data folder. Two would overwrite each other's records and start every timed
// job twice. The system itself holds the name and lets go of it when the process ends, however it
// ends, so no stale lock can stay behind.
import {createHash} from 'node:crypto';
import {mkdirSync, realpathSync, rmSync} from 'node:fs';
import {connect, createServer} from 'node:net';
import {homedir} from 'node:os';
import {join} from 'node:path';

/** @param {string} dir */
function address(dir) {
  mkdirSync(dir, {recursive: true, mode: 0o700});
  const name = 'sumai-' + createHash('sha256').update(realpathSync(dir)).digest('hex').slice(0, 24);
  if (process.platform === 'win32') return '\\\\.\\pipe\\' + name;
  if (process.platform === 'linux') return '\0' + name;
  const folder = join(homedir(), process.platform === 'darwin' ? 'Library/Caches' : '.cache');
  mkdirSync(folder, {recursive: true});
  return join(folder, name + '.sock');
}
/** @param {string} path @returns {Promise<boolean>} */
const answers = path => new Promise(ok => { const s = connect(path, () => { s.destroy(); ok(true); }); s.on('error', () => ok(false)); });
/** @param {string} dir @returns {Promise<(() => Promise<void>) | null>} the way to let go, or null when another copy holds the folder */
export async function holdData(dir) {
  const path = address(dir);
  for (let i = 0; i < 2; i++) {
    const server = createServer(s => s.destroy()), held = await new Promise((ok, no) => {
      server.once('error', e => /** @type {any} */ (e).code === 'EADDRINUSE' || /** @type {any} */ (e).code === 'EACCES' ? ok(false) : no(e));
      server.listen(path, () => ok(true));
    });
    if (held) { server.unref(); return () => new Promise(ok => { server.close(() => ok()); }); }
    // Only a socket file can outlive its process.
    if (!path.startsWith('/') || await answers(path)) return null;
    rmSync(path, {force: true});
  }
  return null;
}

// @ts-check
// What the launcher and the updater both need to know about this copy of the app.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {findRunning} from '../src/instance.mjs';

export const root = fileURLToPath(new URL('..', import.meta.url));
export const windows = process.platform === 'win32';
export const stop = (/** @type {string} */ message) => { console.error('\n' + message); process.exit(1); };

/** Settings come from web/.env unless they are already set, exactly as in server.mjs. */
export function settings() {
  try { process.loadEnvFile(join(root, '.env')); } catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error; }
  const dataDir = process.env.SUMAI_DATA_DIR || join(root, 'data'), port = Number(process.env.PORT || 3000);
  let token = null;
  try { token = readFileSync(join(dataDir, 'access-token'), 'utf8').trim(); } catch { /* not started yet */ }
  return {dataDir, port, token, shared: Boolean(process.env.SUMAI_WEB_USERS)};
}
/** Port 0 means "any free port", so there is nothing to look for. */
export const running = async (/** @type {ReturnType<typeof settings>} */ s) =>
  s.shared || !Number.isInteger(s.port) || s.port < 1 || s.port > 65535 ? {state: /** @type {const} */ ('free')} : await findRunning(s);

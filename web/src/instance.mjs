// @ts-check
// Tells copies of the app apart: which build is running, and whether the program that answers on
// a port is this user's own SumAI Agent. Used by the server, the launcher and the updater.
import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
/** Changes with any file the running app is made of. */
export function buildId() {
  const hash = createHash('sha256');
  const add = (/** @type {string} */ name) => hash.update(name + '\0').update(readFileSync(join(root, name))).update('\0');
  for (const dir of ['config', 'public', 'src']) {
    const files = readdirSync(join(root, dir), {recursive: true, withFileTypes: true}).filter(f => f.isFile()).map(f => join(f.parentPath, f.name).slice(root.length).replaceAll('\\', '/'));
    for (const file of files.sort()) add(file);
  }
  for (const file of ['server.mjs', 'package-lock.json', '../package/MANIFEST.sha256']) add(file);
  return hash.digest('hex').slice(0, 16);
}
export const NONCE = /^[A-Za-z0-9_-]{22,64}$/;
/** Only a holder of the access token can produce this; it does not reveal the token. The port is
 * part of it, so another program cannot pass on the answer of the real app.
 * @param {string} token @param {string} nonce @param {string} build @param {number} port */
export const proof = (token, nonce, build, port) => createHmac('sha256', token).update(JSON.stringify(['sumai-instance-v1', nonce, build, port])).digest('base64url');

/** Who answers on this port? 'mine' is certain; 'other' is any other program.
 * @param {{port: number, token: string | null, timeoutMs?: number}} options @returns {Promise<{state: 'free' | 'other'} | {state: 'mine', build: string}>} */
export async function findRunning({port, token, timeoutMs = 3000}) {
  const nonce = randomBytes(24).toString('base64url');
  try {
    const response = await fetch(`http://127.0.0.1:${port}/instance?nonce=${nonce}`, {redirect: 'error', signal: AbortSignal.timeout(timeoutMs)});
    const {build, proof: given} = JSON.parse((await response.text()).slice(0, 1000));
    if (token && typeof build === 'string' && typeof given === 'string') {
      const want = Buffer.from(proof(token, nonce, build, port)), got = Buffer.from(given);
      if (want.length === got.length && timingSafeEqual(want, got)) return {state: 'mine', build};
    }
    return {state: 'other'};
  } catch (error) {
    return {state: /** @type {any} */ (error)?.cause?.code === 'ECONNREFUSED' ? 'free' : 'other'};
  }
}

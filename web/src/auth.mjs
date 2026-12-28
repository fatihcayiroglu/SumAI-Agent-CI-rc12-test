// @ts-check
// Access tokens. The Agent has no account system, so the web app adds none: whoever holds a
// token is that user, and a user name sent by the browser is never trusted.
// Without SUMAI_WEB_USERS there is one user, whose token is created on first start. It is needed
// even on loopback, because other accounts and programs on the same machine can reach the port.
import {createHash, randomBytes} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {AppError} from './errors.mjs';

export const TOKEN = /^[A-Za-z0-9_-]{32,256}$/;
export const LOCAL_USER = 'local';
const digest = (/** @type {string} */ token) => createHash('sha256').update(token).digest('hex');

/** @param {string} dir */
function localToken(dir) {
  const path = join(dir, 'access-token');
  mkdirSync(dir, {recursive: true, mode: 0o700});
  try { writeFileSync(path, randomBytes(32).toString('base64url') + '\n', {flag: 'wx', mode: 0o600}); } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e)?.code !== 'EEXIST') throw e;
  }
  const token = readFileSync(path, 'utf8').trim();
  if (!TOKEN.test(token)) throw new Error('the access-token file in the data folder is damaged; delete it to create a new one');
  return token;
}
/** @param {import('./config.mjs').Config} config */
export function accessTokens(config) {
  const single = config.users ? null : localToken(config.dataDir);
  /** Looked up by digest, so response time says nothing about how much of a token was right.
   * @type {Map<string, string>} */
  const users = new Map(Object.entries(config.users ?? {[LOCAL_USER]: /** @type {string} */ (single)}).map(([uid, token]) => [digest(token), uid]));
  /** @param {import('express').Request} req @param {import('express').Response} res @param {import('express').NextFunction} next */
  const authenticate = (req, res, next) => {
    const token = /^Bearer (\S+)$/.exec(req.get('authorization') ?? '')?.[1] ?? '';
    const uid = TOKEN.test(token) ? users.get(digest(token)) : undefined;
    if (uid === undefined) throw new AppError('unauthenticated', 401);
    res.locals.uid = uid;
    next();
  };
  return {single, authenticate};
}

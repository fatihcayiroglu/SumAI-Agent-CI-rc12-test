// @ts-check
// The one folder in which tools may keep text files (RC111). Every user has an own folder with plain
// file names only: no paths, no links, no programs started from it.
import {createHash, randomBytes} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat, mkdir, open, readdir, rename, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {AppError} from './errors.mjs';

export const FILE_LIMITS = Object.freeze({files: 100, bytes: 300_000, total: 20_000_000});
const NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]{0,99}$/u, RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;
/** @param {unknown} name @returns {string} */
export function fileName(name) {
  if (typeof name !== 'string' || !NAME.test(name) || /[ .]$/.test(name) || name.includes('..') || RESERVED.test(name)) throw new AppError('invalid_file_name');
  return name.normalize('NFC');
}
/** @param {string} dataDir */
export function workFiles(dataDir) {
  const folder = (/** @type {string} */ uid) => join(dataDir, 'files', createHash('sha256').update(uid).digest('hex'));
  /** @param {string} uid */
  async function list(uid) {
    const dir = folder(uid), out = [];
    for (const name of await readdir(dir).catch(() => [])) {
      const s = await lstat(join(dir, name)).catch(() => null);
      if (s?.isFile() && NAME.test(name)) out.push({name, bytes: s.size, changedAt: s.mtime.toISOString()});
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }
  /** @param {string} uid @param {unknown} raw */
  async function read(uid, raw) {
    const path = join(folder(uid), fileName(raw));
    if (!(await lstat(path).catch(() => null))?.isFile()) throw new AppError('file_not_found', 404);
    // Opened without following a link that was put there in between.
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      if ((await file.stat()).size > FILE_LIMITS.bytes * 4) throw new AppError('file_too_large', 413);
      try { return new TextDecoder('utf-8', {fatal: true}).decode(await file.readFile()); } catch { throw new AppError('file_not_text'); }
    } finally { await file.close(); }
  }
  /** @param {string} uid @param {unknown} raw @param {unknown} text */
  async function write(uid, raw, text) {
    const name = fileName(raw), dir = folder(uid);
    if (typeof text !== 'string' || text.includes('\0')) throw new AppError('file_not_text');
    const bytes = Buffer.byteLength(text);
    if (bytes > FILE_LIMITS.bytes) throw new AppError('file_too_large', 413);
    await mkdir(dir, {recursive: true, mode: 0o700});
    const others = (await list(uid)).filter(f => f.name !== name);
    if (others.length >= FILE_LIMITS.files || others.reduce((n, f) => n + f.bytes, bytes) > FILE_LIMITS.total) throw new AppError('too_many_files');
    const temp = join(dir, '.' + randomBytes(8).toString('hex'));
    try {
      const file = await open(temp, 'wx', 0o600);
      try { await file.writeFile(text); await file.sync(); } finally { await file.close(); }
      await rename(temp, join(dir, name));
    } catch (e) { await rm(temp, {force: true}); throw e; }
  }
  return {
    list, read, write,
    /** @param {string} uid @param {unknown} name */
    async remove(uid, name) { const path = join(folder(uid), fileName(name)); if (!(await lstat(path).catch(() => null))?.isFile()) throw new AppError('file_not_found', 404); await rm(path); },
    /** @param {string} uid @param {string} tool @param {any} input @returns {{details: any, run: () => Promise<string>}} */
    prepare(uid, tool, input) {
      if (tool === 'files_list') return {details: {sends: false}, run: async () => (await list(uid)).map(f => `${f.name} (${f.bytes} bytes)`).join('\n') || 'No files.'};
      const name = fileName(input.name), details = {sends: false, file: name};
      if (tool === 'file_read') return {details, run: () => read(uid, name)};
      if (tool === 'file_write') { if (typeof input.text !== 'string') throw new AppError('invalid_tool_input'); return {details, run: async () => { await write(uid, name, input.text); return `Saved ${name}.`; }}; }
      return {details, run: async () => { await this.remove(uid, name); return `Deleted ${name}.`; }};
    },
    /** @param {string} uid */
    erase: uid => rm(folder(uid), {recursive: true, force: true}),
  };
}

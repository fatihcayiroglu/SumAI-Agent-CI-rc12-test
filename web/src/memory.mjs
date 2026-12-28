// @ts-check
// Long and short term memory (RC108). Off until the user allows it. Notes live in the user's own
// record, every call names its scopes, and finding or shortening text never leaves this process.
import {randomBytes} from 'node:crypto';
import {AppError, safeCode} from './errors.mjs';
import {remember, recall, compress, suggest, exportMemory, importMemory, conflictsOf, dropExpired, isLocalProvider, MEMORY_LIMITS} from './engine.mjs';
import {only} from './verify.mjs';

/** @typedef {{id: string, text: string, scope: string, source: {kind: string, ref: string | null}, createdAt: string, updatedAt: string, pinned: boolean, localOnly: boolean, expiresAt: string | null}} Note */
/** @typedef {{enabled: boolean, items: Note[], projects: {id: string, name: string}[]}} Memory */
const ID = /^[\w-]{1,64}$/, MAX_PROJECTS = 30;
const CODES = new Set(['invalid_memory', 'empty_memory', 'memory_too_long', 'sensitive_memory', 'memory_is_instruction', 'memory_not_found', 'memory_full', 'invalid_memory_file']);
/** @template T @param {() => T} work @returns {T} */
function checked(work) {
  try { return work(); } catch (e) {
    const code = safeCode(e);
    if (!code || !CODES.has(code)) throw e;
    throw new AppError(code, code === 'memory_not_found' ? 404 : 400, Array.isArray(/** @type {any} */ (e).kinds) ? {kinds: /** @type {any} */ (e).kinds} : undefined);
  }
}
/** @param {any} raw the `memory` field of a question @returns {{chat: string | null, project: string | null} | null} */
export function memoryRequest(raw) {
  if (raw === undefined || raw === null) return null;
  const ok = (/** @type {unknown} */ x) => x === null || x === undefined || typeof x === 'string' && ID.test(x);
  if (!only(raw, ['chat', 'project']) || !ok(raw.chat) || !ok(raw.project)) throw new AppError('invalid_memory');
  return {chat: raw.chat ?? null, project: raw.project ?? null};
}
/** What a question may use: shared notes, those of its project and those of its own chat.
 * @param {import('./store.mjs').UserRecord} user @param {{memory: ReturnType<typeof memoryRequest>, question: string, history: any[], targets: {provider: string}[]}} r @param {number} nowMs */
export function recalled(user, r, nowMs) {
  if (!r.memory || !user.memory.enabled) return null;
  const {chat, project} = r.memory, before = r.history.findLast(m => m.role === 'user')?.content.slice(0, 2000) ?? '';
  return recall(user.memory.items, {query: r.question + '\n' + before, now: nowMs, cloud: r.targets.some(t => !isLocalProvider(t.provider)),
    scopes: ['all', ...(project && user.memory.projects.some(p => p.id === project) ? ['project:' + project] : []), ...(chat ? ['chat:' + chat] : [])]});
}
/** @param {import('./store.mjs').UserRecord} user @param {string} question */
export const suggestions = (user, question) => user.memory.enabled ? suggest(question).filter(s => !user.memory.items.some(x => x.text === s)) : [];

/** @param {{store: import('./store.mjs').UserStore, now: () => number}} deps */
export function memories({store, now}) {
  const allowed = (/** @type {string} */ uid) => { const user = store.get(uid); if (!user.memory.enabled) throw new AppError('memory_disabled', 403); return user.memory; };
  const scopeOf = (/** @type {Memory} */ m, /** @type {any} */ scope) => {
    if (typeof scope !== 'string' || !(scope === 'all' || scope.startsWith('chat:') && ID.test(scope.slice(5)) || m.projects.some(p => scope === 'project:' + p.id))) throw new AppError('invalid_memory_scope');
    return scope;
  };
  const view = (/** @type {Memory} */ m) => { const items = dropExpired(m.items, now()); return {enabled: m.enabled, projects: m.projects, limits: MEMORY_LIMITS, items: items.map((/** @type {Note} */ x) => ({...x, conflicts: conflictsOf(x, items)}))}; };
  /** @param {string} uid @param {(m: Memory) => void} change */
  const save = async (uid, change) => { const m = store.get(uid).memory; change(m); await store.save(uid); return view(m); };
  const flags = (/** @type {any} */ b) => { if (![undefined, true, false].includes(b.pinned) || ![undefined, true, false].includes(b.localOnly)) throw new AppError('invalid_memory'); return {...(b.pinned === undefined ? {} : {pinned: b.pinned}), ...(b.localOnly === undefined ? {} : {localOnly: b.localOnly})}; };
  return {
    /** Shown even when switched off, so what is stored can always be seen and deleted. @param {string} uid */
    view: uid => view(store.get(uid).memory),
    /** @param {string} uid @param {any} b */
    configure(uid, b) {
      if (!only(b, ['enabled']) || typeof b.enabled !== 'boolean') throw new AppError('invalid_settings');
      return save(uid, m => { m.enabled = b.enabled; });
    },
    /** @param {string} uid @param {any} b */
    async add(uid, b) {
      const m = allowed(uid);
      if (!only(b, ['text', 'scope', 'pinned', 'localOnly', 'source', 'chat']) || !['user', 'chat', 'summary'].includes(b.source ?? 'user') || b.chat !== undefined && (typeof b.chat !== 'string' || !ID.test(b.chat))) throw new AppError('invalid_memory');
      const r = checked(() => remember(m.items, {text: b.text, scope: scopeOf(m, b.scope ?? 'all'), source: {kind: b.source ?? 'user', ref: b.chat ?? null}, ...flags(b)}, {now: now()}));
      return {id: r.item.id, added: r.added, ...await save(uid, x => { x.items = r.items; })};
    },
    /** @param {string} uid @param {string} id @param {any} b */
    async change(uid, id, b) {
      const m = allowed(uid), old = m.items.find(x => x.id === id);
      if (!only(b, ['text', 'scope', 'pinned', 'localOnly'])) throw new AppError('invalid_memory');
      if (!old) throw new AppError('memory_not_found', 404);
      const r = checked(() => remember(m.items, {text: b.text ?? old.text, scope: scopeOf(m, b.scope ?? old.scope), ...flags(b), replaces: id}, {now: now()}));
      return save(uid, x => { x.items = r.items; });
    },
    /** Works while switched off as well. @param {string} uid @param {string} id */
    remove(uid, id) { return save(uid, m => { m.items = m.items.filter(x => x.id !== id); }); },
    /** @param {string} uid @param {unknown} scope */
    clear(uid, scope) {
      if (scope !== undefined && (typeof scope !== 'string' || !/^(?:all|(?:chat|project):[\w-]{1,64})$/.test(scope))) throw new AppError('invalid_memory_scope');
      return save(uid, m => { m.items = scope === undefined ? [] : m.items.filter(x => x.scope !== scope); });
    },
    /** @param {string} uid @param {any} b */
    addProject(uid, b) {
      const m = allowed(uid), name = typeof b?.name === 'string' ? b.name.replace(/\s+/g, ' ').trim() : '';
      if (!only(b, ['name']) || !name || name.length > 60 || m.projects.length >= MAX_PROJECTS || m.projects.some(p => p.name === name)) throw new AppError('invalid_project');
      return save(uid, x => { x.projects.push({id: 'p' + randomBytes(6).toString('hex'), name}); });
    },
    /** A project takes its notes with it. @param {string} uid @param {string} id */
    removeProject(uid, id) { return save(uid, m => { m.projects = m.projects.filter(p => p.id !== id); m.items = m.items.filter(x => x.scope !== 'project:' + id); }); },
    /** @param {string} uid */
    export(uid) { const {items, projects} = store.get(uid).memory; return {...exportMemory(items, {now: now()}), projects}; },
    /** @param {string} uid @param {any} b */
    async import(uid, b) {
      const m = allowed(uid);
      if (b === null || typeof b !== 'object' || !Array.isArray(b.items)) throw new AppError('invalid_memory_file');
      const {projects = [], ...file} = b;
      if (!Array.isArray(projects) || projects.length > MAX_PROJECTS || projects.some(p => !only(p, ['id', 'name']) || typeof p.id !== 'string' || !ID.test(p.id) || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 60)) throw new AppError('invalid_memory_file');
      // Projects are matched by name; their notes follow. A note of a project the file does not name becomes shared only by hand, so it is refused.
      const all = [...m.projects], moved = new Map();
      for (const p of projects) { let own = all.find(x => x.name === p.name); if (!own) all.push(own = {id: 'p' + randomBytes(6).toString('hex'), name: p.name}); moved.set('project:' + p.id, 'project:' + own.id); }
      if (all.length > MAX_PROJECTS) throw new AppError('invalid_project');
      const items = file.items.map((/** @type {any} */ x) => typeof x?.scope === 'string' && x.scope.startsWith('project:') ? {...x, scope: moved.get(x.scope) ?? ''} : x);
      const r = checked(() => importMemory(m.items, {...file, items}, {now: now()}));
      return {added: r.added, known: r.known, refused: r.refused, ...await save(uid, x => { x.items = r.items; x.projects = all; })};
    },
    /** A draft only; the user saves it. Whole sentences of the chat, chosen here without a model. @param {any} b */
    summary(b) {
      if (!only(b, ['history']) || !Array.isArray(b.history) || b.history.length > 200) throw new AppError('invalid_history');
      const {text, ...rest} = checked(() => compress(b.history, {maxChars: 560}));
      return {...rest, text: text.replace(/^(?:User|Assistant): /gm, '').replace(/\n/g, ' ')};
    },
  };
}

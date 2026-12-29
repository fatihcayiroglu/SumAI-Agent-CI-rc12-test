// @ts-check
// Connected tool servers (RC112): addresses and programs on this computer, their tools, resources and
// prompts, what each may do, and their credentials. A server is untrusted; what it says is data.
import {randomBytes} from 'node:crypto';
import {readFile, rm, stat} from 'node:fs/promises';
import {homedir} from 'node:os';
import {basename, dirname, isAbsolute, join} from 'node:path';
import {AppError} from './errors.mjs';
import {digest} from './plan-store.mjs';
import {only} from './verify.mjs';
import {listMcpTools, callMcpTool, readMcpResource, getMcpPrompt, mcpEndpoint, checkProgram, checkProgramEnv, programIsolation, programCommand} from './engine.mjs';

/** @typedef {{id: string, kind?: 'http' | 'program', url: string, host: string, local: boolean, title?: string, name: string, program?: {program: string, args: string[], folders: {path: string, write: boolean}[]}, permission?: 'ask' | 'allow' | 'off',
 *   transport?: string, level?: string | null, isolation?: string | null, version?: string, checkedAt?: string, envNames?: string[], tools: any[], resources?: any[], templates?: any[], prompts?: any[]}} Server */
export const MAX_SERVERS = 12;
const title = (/** @type {unknown} */ x) => { if (x === undefined || x === null || x === '') return ''; if (typeof x !== 'string' || x.length > 60 || /[\p{Cc}\p{Cf}]/u.test(x)) throw new AppError('invalid_mcp_url'); return x.trim(); };
/** Settings files in which other programs keep their list of tool servers. */
const KNOWN = () => {
  const home = homedir(), data = process.env.APPDATA ?? join(home, 'AppData', 'Roaming');
  return process.platform === 'win32' ? [['Claude Desktop', join(data, 'Claude', 'claude_desktop_config.json')], ['VS Code', join(data, 'Code', 'User', 'mcp.json')], ['Cursor', join(home, '.cursor', 'mcp.json')]]
    : process.platform === 'darwin' ? [['Claude Desktop', join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')], ['VS Code', join(home, 'Library', 'Application Support', 'Code', 'User', 'mcp.json')], ['Cursor', join(home, '.cursor', 'mcp.json')]]
      : [['VS Code', join(home, '.config', 'Code', 'User', 'mcp.json')], ['Cursor', join(home, '.cursor', 'mcp.json')]];
};
const isFile = (/** @type {string} */ p) => stat(p).then(s => s.isFile(), () => false);

/** @param {{config: import('./config.mjs').Config, plans: any, vault: import('./vault.mjs').KeyVault, service: any, now: () => number, transport?: any, dataDir: string, get: (uid: string) => any, save: (uid: string) => Promise<void>, checked: <T>(work: () => T) => T, known: (e: unknown) => never, missing: (x: any) => any, known_files?: string[][]}} deps */
export function serverDesk({config, plans, vault, service, now, transport, dataDir, get, save, checked, known, missing}) {
  const list = (/** @type {string} */ uid) => /** @type {Server[]} */ (get(uid).servers), find = (/** @type {string} */ uid, /** @type {string} */ id) => /** @type {Server} */ (missing(list(uid).find(x => x.id === id)));
  const secretName = (/** @type {string} */ id) => 'mcp-' + id;
  /** @param {string} uid @param {string} id @returns {{token?: string, env?: Record<string, string>}} */
  const secret = (uid, id) => JSON.parse(vault.open(uid, secretName(id)) ?? '{}');
  const target = (/** @type {Server} */ s) => s.program ?? s.url;
  const folder = (/** @type {string} */ id) => join(dataDir, 'programs', id);
  /** @param {string} uid @param {{id: string, permission?: string, transport?: string}} s @param {any} [given] */
  function options(uid, s, given) {
    const own = given ?? secret(uid, s.id);
    return /** @type {any} */ ({...transport, allowLocal: config.localTools, allowPrograms: config.localPrograms, token: own.token ?? null, knownKeys: service.secrets(uid), ...(s.transport === 'sse' ? {transport: 'sse'} : {}),
      program: {workDir: folder(s.id), secretDirs: [dataDir], env: own.env ?? {}, requireOs: s.permission === 'allow'}});
  }
  /** What was entered, checked. @param {any} b @returns {Pick<Server, 'kind' | 'url' | 'host' | 'local' | 'program'>} */
  function described(b) {
    if (b.program === undefined) return {kind: 'http', .../** @type {{url: string, host: string, local: boolean}} */ (checked(() => mcpEndpoint(b.url, {allowLocal: config.localTools})))};
    if (!config.localPrograms) throw new AppError('programs_not_allowed', 403);
    const program = checked(() => checkProgram({program: b.program, ...(b.args ? {args: b.args} : {}), ...(b.folders ? {folders: b.folders} : {})}));
    return {kind: 'program', url: '', host: basename(program.program), local: true, program};
  }
  const FIELDS = ['id', 'url', 'program', 'args', 'folders'];
  const bound = (/** @type {string} */ uid, /** @type {any} */ b, /** @type {any} */ d) => digest({kind: 'mcp', uid, id: b.id ?? null, d});
  return {
    find, options, target,
    /** The view of the page: no secret, no digest a person cannot use. @param {string} uid */
    view: uid => list(uid).map(s => ({resources: [], templates: [], prompts: [], permission: 'ask', kind: 'http', ...s, title: s.title || s.name, hasToken: vault.open(uid, secretName(s.id)) !== null})),
    /** Whether a call of this server may go without a question: only inside an operating system sandbox, without folders to write to. @param {Server} s */
    sealed: s => s.kind === 'program' && s.level === 'os' && !s.program?.folders.some(f => f.write),
    /** @param {string} uid @param {any} b */
    async plan(uid, b) {
      if (!only(b, FIELDS)) throw new AppError('invalid_mcp_url');
      const d = described(b);
      if (b.id !== undefined) find(uid, b.id);
      if (!d.program) return {...plans.issue(uid, bound(uid, b, d)), host: d.host, local: d.local};
      // Everything but the start itself: what would run, under which isolation, or why not.
      const {mkdir} = await import('node:fs/promises');
      await mkdir(folder('deneme'), {recursive: true, mode: 0o700});
      const c = await programCommand(d.program, /** @type {any} */ ({workDir: folder('deneme'), secretDirs: [dataDir]})).catch(e => /** @type {any} */ (known(e)));
      return {...plans.issue(uid, bound(uid, b, d)), host: d.host, local: true, program: d.program, level: c.level, isolation: c.kind};
    },
    /** Connects, or changes a connection. New and changed tools start switched off. @param {import('./tools.mjs').Call} call */
    async connect({uid, body: b, signal}) {
      if (!only(b, [...FIELDS, 'title', 'token', 'env', 'planId']) || ![undefined, null].includes(b.token) && typeof b.token !== 'string') throw new AppError('invalid_mcp_url');
      const d = described(b), name = title(b.title), old = b.id !== undefined ? find(uid, b.id) : list(uid).find(s => s.kind !== 'program' && d.kind === 'http' && s.url === d.url);
      const env = b.env === undefined ? undefined : checked(() => checkProgramEnv(b.env));
      if (!old && list(uid).length >= MAX_SERVERS) throw new AppError('too_many_servers');
      plans.redeem(uid, b.planId, bound(uid, b, d));
      const id = old?.id ?? 's' + randomBytes(6).toString('hex'), before = old ? secret(uid, old.id) : {};
      // A token belongs to the address it was given for.
      const own = d.kind === 'program' ? {env: env ?? (old?.kind === 'program' ? before.env : undefined) ?? {}} : {token: b.token || (old?.url === d.url ? before.token : undefined)};
      let found;
      try { found = await listMcpTools(target(/** @type {any} */ (d)), {...options(uid, {id}, own), signal}); } catch (e) { if (!old) await rm(folder(id), {recursive: true, force: true}); return known(e); }
      const last = list(uid).find(s => s.id === id), same = last && last.url === d.url && JSON.stringify(last.program) === JSON.stringify(d.program);
      const {tools, ...rest} = found, entry = /** @type {Server} */ ({id, ...d, ...rest, title: name || last?.title || '', permission: same ? last.permission ?? 'ask' : 'ask', checkedAt: new Date(now()).toISOString(), envNames: Object.keys(own.env ?? {}),
        tools: tools.map((/** @type {any} */ x) => ({...x, enabled: same ? last.tools.some(o => o.digest === x.digest && o.enabled) : false}))});
      if (entry.permission === 'allow' && !this.sealed(entry)) entry.permission = 'ask';
      get(uid).servers = last ? list(uid).map(s => s.id === id ? entry : s) : [...list(uid), entry];
      if (own.token || Object.keys(own.env ?? {}).length) await vault.seal(uid, secretName(id), JSON.stringify(own)); else await vault.drop(uid, secretName(id));
      await save(uid);
    },
    /** @param {string} uid @param {string} id @param {any} b */
    async change(uid, id, b) {
      const s = find(uid, id);
      if (!only(b, ['tool', 'enabled', 'permission', 'title'])) throw new AppError('invalid_tool_policy');
      if (b.permission !== undefined) {
        if (!['ask', 'allow', 'off'].includes(b.permission)) throw new AppError('invalid_tool_policy');
        if (b.permission === 'allow' && !this.sealed(s)) throw new AppError('tool_needs_approval');
        s.permission = b.permission;
      }
      if (b.title !== undefined) s.title = title(b.title);
      if (b.tool !== undefined) { if (typeof b.enabled !== 'boolean') throw new AppError('invalid_tool_policy'); missing(s.tools.find(x => x.name === b.tool)).enabled = b.enabled; }
      await save(uid);
    },
    /** Is it there, how fast, and does it still offer the same? Changes nothing. @param {import('./tools.mjs').Call & {id: string}} call */
    async test({uid, id, signal}) {
      const s = find(uid, id), began = performance.now(), found = await listMcpTools(target(s), {...options(uid, s), timeoutMs: 20_000, signal}).catch(known);
      const changed = found.tools.filter((/** @type {any} */ x) => !s.tools.some(o => o.digest === x.digest)).length + s.tools.filter(o => !found.tools.some((/** @type {any} */ x) => x.name === o.name)).length;
      return {ok: true, ms: Math.round(performance.now() - began), transport: found.transport, level: found.level, protocolVersion: found.protocolVersion, version: found.version, tools: found.tools.length, resources: found.resources.length + found.templates.length, prompts: found.prompts.length, changed};
    },
    /** A resource or a prompt text, for the person. @param {import('./tools.mjs').Call & {id: string}} call */
    async read({uid, id, body: b, signal}) {
      const s = find(uid, id);
      if (!only(b, ['uri', 'prompt', 'args', 'localOnly']) || (b.uri === undefined) === (b.prompt === undefined)) throw new AppError('invalid_tool_input');
      if (s.permission === 'off') throw new AppError('tool_switched_off');
      if (b.localOnly === true && !s.local) throw new AppError('privacy_local_only_violation', 403);
      const o = {...options(uid, s), signal};
      try { return await (b.uri !== undefined ? readMcpResource(target(s), b.uri, o) : getMcpPrompt(target(s), b.prompt, b.args ?? {}, o)); } catch (e) { return known(e); }
    },
    /** @param {string} uid @param {Server} s @param {any} tool @param {any} args @param {AbortSignal} signal */
    call: (uid, s, tool, args, signal) => callMcpTool(target(s), {name: tool.name, args, digest: tool.digest}, {...options(uid, s), approved: true, signal}),
    /** @param {string} uid @param {string} id */
    async remove(uid, id) { get(uid).servers = list(uid).filter(s => s.id !== id); await vault.drop(uid, secretName(id)); if (/^s[0-9a-f]+$/.test(id)) await rm(folder(id), {recursive: true, force: true}); await save(uid); },
    /** @param {string} uid */
    async erase(uid) { for (const s of list(uid)) if (/^s[0-9a-f]+$/.test(s.id)) await rm(folder(s.id), {recursive: true, force: true}); },
    /** Servers that other programs on this computer know. Read only on request; nothing is started and no secret is shown. @param {string[][]} [files] */
    async discover(files = KNOWN()) {
      if (!config.localPrograms) throw new AppError('programs_not_allowed', 403);
      const found = /** @type {any[]} */ ([]), bin = dirname(process.execPath), roots = [join(bin, '..', 'lib', 'node_modules'), join(bin, 'node_modules'), join(process.env.APPDATA ?? bin, 'npm', 'node_modules'), join(homedir(), '.npm-global', 'lib', 'node_modules'), '/usr/local/lib/node_modules', '/opt/homebrew/lib/node_modules'];
      for (const [from, path] of files) {
        let x;
        try { const raw = await readFile(path, 'utf8'); if (raw.length > 1_000_000) continue; x = JSON.parse(raw); } catch { continue; }
        for (const [name, s] of Object.entries(x?.mcpServers ?? x?.servers ?? {}).slice(0, 50)) {
          if (!s || typeof s !== 'object') continue;
          const args = Array.isArray(s.args) ? s.args.filter((/** @type {any} */ a) => typeof a === 'string') : [], one = {from, title: name.slice(0, 60), envNames: Object.keys(s.env ?? {}).slice(0, 20)};
          if (typeof s.url === 'string') { found.push({...one, url: s.url.slice(0, 500), needsToken: Boolean(s.headers)}); continue; }
          if (typeof s.command !== 'string') continue;
          const command = basename(s.command).replace(/\.(?:exe|cmd)$/i, '');
          if (command === 'npx') {
            const rest = args.filter((/** @type {string} */ a) => !['-y', '--yes'].includes(a)), id = String(rest[0] ?? '').replace(/(?<=.)@[^@/]*$/, '');
            let at = /** @type {string | null} */ (null);
            if (/^(?:@[\w.-]+\/)?[\w.-]+$/.test(id)) for (const r of roots) if (await isFile(join(r, id, 'package.json'))) { at = join(r, id); break; }
            found.push({...one, ...(at ? {program: at} : {install: id.slice(0, 200)}), args: rest.slice(1)});
          } else if (command === 'node' && args[0] && isAbsolute(args[0])) found.push({...one, program: args[0], args: args.slice(1)});
          else if (isAbsolute(s.command)) found.push({...one, program: s.command, args});
          else found.push({...one, unsupported: s.command.slice(0, 200)});
        }
      }
      return {found: found.slice(0, 50), isolation: await this.isolation()};
    },
    /** What this computer offers for programs. */
    async isolation() { if (!config.localPrograms) return {programs: false}; const i = await programIsolation(); return {programs: true, os: i.os?.kind ?? null, node: i.node, platform: process.platform}; },
  };
}

// @ts-check
// Tool servers: connect, test, change and remove them, and use what they offer.
import {el, ask, toast} from './dom.js';
import {t, tCode} from './i18n.js';
import {api, explain, ApiError} from './api.js';
import {state} from './state.js';
import {group, field, choose} from './settings.js';
import {number, when} from './format.js';
import {resultView} from './tools.js';

const blank = () => ({id: '', kind: 'http', title: '', url: '', program: '', args: '', folders: '', env: '', found: /** @type {any} */ (null), shown: /** @type {Record<string, any>} */ ({}), open: '', form: false});
let kept = blank();
export const forgetServers = () => { kept = blank(); };
const lines = (/** @type {string} */ s) => s.split('\n').map(x => x.trim()).filter(Boolean);
/** @param {any} d the answer of /api/tools @param {{act: (work: () => Promise<any>) => Promise<void>, hooks: import('./workspace.js').WorkspaceHooks, redraw: () => void, close: () => void}} context */
export function serverPart(d, {act, hooks, redraw, close}) {
  const programs = d.localPrograms;
  return group(t('serverTitle'), t(programs ? 'serverHintPrograms' : d.localTools ? 'serverHintLocal' : 'serverHint'), ...d.servers.map(one), !d.servers.length && el('div', {class: 'hint'}, t('serverEmpty')),
    kept.form ? form() : el('div', {class: 'actions'}, el('button', {class: 'btn', type: 'button', id: 'serverNew', onclick: () => { kept = {...blank(), form: true}; redraw(); }}, t('serverNew')), programs && el('button', {class: 'btn', type: 'button', id: 'serverDiscover', onclick: discover}, t('serverDiscover'))), kept.found && foundList());

  function one(/** @type {any} */ s) {
    const open = kept.open === s.id, status = el('div', {role: 'status', class: 'hint'}), shown = kept.shown[s.id], offers = [[s.tools.length, 'serverTools'], [s.resources.length + s.templates.length, 'serverResources'], [s.prompts.length, 'serverPrompts']];
    if (shown) status.replaceChildren(typeof shown === 'string' ? shown : resultPart(s, shown));
    const say = (/** @type {any} */ x) => { kept.shown[s.id] = x; status.replaceChildren(typeof x === 'string' ? x : resultPart(s, x)); };
    const work = async (/** @type {() => Promise<any>} */ f) => { say(t('verifyBusy')); try { say(await f()); } catch (e) { say(problem(e)); } };
    const local = () => { if (state.prefs.localOnly && !s.local) throw new ApiError('privacy_local_only_violation', 0); };
    const read = (/** @type {any} */ body) => work(async () => { local(); return api('POST', `/api/tools/servers/${s.id}/read`, {...body, localOnly: state.prefs.localOnly}); });
    const may = choose([...(s.level === 'os' ? ['allow'] : []), 'ask', 'off'].map(v => ({value: v, label: t('toolMay.' + v)})), s.permission, {dataset: {may: s.id}, onchange: () => act(() => api('PUT', '/api/tools/servers/' + s.id, {permission: may.value}))});
    return el('div', {class: 'note', dataset: {server: s.id}}, el('div', {class: 'tags'}, el('span', {class: 'tag'}, t('serverKind.' + (s.transport ?? 'http'))), s.level && el('span', {class: 'tag ' + (s.level === 'os' ? 'good' : 'warn')}, t('serverLevel.' + s.level)), s.permission === 'off' && el('span', {class: 'tag warn'}, t('toolMay.off'))),
      el('div', {class: 'note-text'}, el('strong', null, s.title), ' ', s.program ? s.program.program : s.host), el('div', {class: 'hint'}, [...offers.filter(o => o[0]).map(([n, k]) => t(String(k), {n: number(/** @type {number} */ (n))})), s.checkedAt && t('serverChecked', {d: when(s.checkedAt)})].filter(Boolean).join(' · ')),
      el('div', {class: 'note-actions'}, el('button', {class: 'link-btn', type: 'button', 'aria-expanded': String(open), dataset: {act: 'offers'}, onclick: () => { kept.open = open ? '' : s.id; redraw(); }}, t(open ? 'flowHide' : 'serverOffers')),
        el('button', {class: 'link-btn', type: 'button', dataset: {act: 'test'}, onclick: () => work(async () => { local(); const r = await api('POST', `/api/tools/servers/${s.id}/test`); return t('serverTestOk', {ms: number(r.ms), n: r.tools}) + ' ' + t(r.changed ? 'serverChanged' : 'serverSame', {n: r.changed}); })}, t('serverTest')),
        el('button', {class: 'link-btn', type: 'button', dataset: {act: 'edit'}, onclick: () => { kept = {...blank(), form: true, id: s.id, kind: s.program ? 'program' : 'http', title: s.title === s.name ? '' : s.title, url: s.url, program: s.program?.program ?? '', args: s.program?.args.join('\n') ?? '', folders: (s.program?.folders ?? []).map((/** @type {any} */ f) => (f.write ? '+' : '') + f.path).join('\n')}; redraw(); }}, t('memEdit')),
        el('button', {class: 'link-btn', type: 'button', dataset: {act: 'refresh'}, onclick: () => connect({id: s.id, ...(s.program ?? {url: s.url})}, {title: s.title === s.name ? '' : s.title})}, t('serverRefresh')),
        el('button', {class: 'link-btn danger', type: 'button', dataset: {act: 'remove'}, onclick: async () => { if (await ask({title: t('serverRemove'), body: [t('serverRemoveAsk', {name: s.title})], actions: [{label: t('cancel'), value: ''}, {label: t('serverRemove'), value: 'yes', kind: 'danger'}]}) === 'yes') act(() => api('DELETE', '/api/tools/servers/' + s.id)); }}, t('serverRemove'))),
      open && el('div', null, field(t('serverMay'), may, t(s.level === 'os' ? 'serverMayHint' : 'serverMayAsk')),
        s.tools.length > 0 && el('h4', null, t('serverTools', {n: s.tools.length})), ...s.tools.map((/** @type {any} */ x) => { const on = el('input', {type: 'checkbox', checked: x.enabled, onchange: () => act(() => api('PUT', '/api/tools/servers/' + s.id, {tool: x.name, enabled: on.checked}))}); return el('div', null, el('label', {class: 'check'}, on, el('span', null, x.name)), x.description && el('div', {class: 'hint'}, x.description), x.suspicious.length > 0 && el('div', {class: 'notice bad'}, t('serverSuspicious'))); }),
        !s.tools.length && el('div', {class: 'hint'}, t('serverNoTools')),
        s.resources.length + s.templates.length > 0 && el('h4', null, t('serverResources', {n: s.resources.length + s.templates.length})), ...s.resources.map((/** @type {any} */ x) => offer(x.name || x.uri, x.description, x.uri, () => read({uri: x.uri}))),
        ...s.templates.map((/** @type {any} */ x) => { const uri = el('input', {type: 'text', value: x.uri}); return el('div', null, field(x.name || x.uri, uri, t('serverTemplate')), el('button', {class: 'link-btn', type: 'button', onclick: () => read({uri: uri.value})}, t('serverRead'))); }),
        s.prompts.length > 0 && el('h4', null, t('serverPrompts', {n: s.prompts.length})), ...s.prompts.map((/** @type {any} */ x) => {
          /** @type {Record<string, string>} */
          const args = {};
          return el('div', null, el('div', {class: 'note-text'}, x.name), x.description && el('div', {class: 'hint'}, x.description), ...x.args.map((/** @type {any} */ a) => { const c = el('input', {type: 'text', oninput: () => { if (c.value) args[a.name] = c.value; else delete args[a.name]; }}); return field(a.name + (a.required ? ' *' : ''), c, a.description); }),
            el('button', {class: 'link-btn', type: 'button', dataset: {prompt: x.name}, onclick: () => read({prompt: x.name, args})}, t('serverGet')));
        })), status);
  }
  function offer(/** @type {string} */ name, /** @type {string} */ about, /** @type {string} */ uri, /** @type {() => void} */ go) {
    return el('div', null, el('div', {class: 'note-text'}, name), about && el('div', {class: 'hint'}, about), el('button', {class: 'link-btn', type: 'button', dataset: {uri}, 'aria-label': `${t('serverRead')}: ${name}`, onclick: go}, t('serverRead')));
  }
  function resultPart(/** @type {any} */ s, /** @type {any} */ r) {
    return el('div', null, resultView(r.text, r), r.leftOut > 0 && el('div', {class: 'hint'}, t('serverLeftOut', {n: r.leftOut})), r.text && el('button', {class: 'link-btn', type: 'button', dataset: {act: 'insert'}, onclick: () => { hooks.insert(r.text.slice(0, 18_000)); close(); toast(t('serverInserted', {name: s.title})); }}, t('serverInsert')));
  }
  function form() {
    const input = (/** @type {'title' | 'url' | 'program'} */ k, /** @type {string} */ id, placeholder = '', type = 'text') => { const c = el('input', {type, id, value: kept[k], placeholder, oninput: () => { kept[k] = c.value; }}); return c; };
    const area = (/** @type {'args' | 'folders' | 'env'} */ k, /** @type {string} */ id, placeholder = '') => { const c = el('textarea', {class: 'short', id, value: kept[k], placeholder, spellcheck: false, oninput: () => { kept[k] = c.value; }}); return c; };
    const program = kept.kind === 'program', kind = choose([{value: 'http', label: t('serverIsAddress')}, {value: 'program', label: t('serverIsProgram')}], kept.kind, {id: 'serverKind', onchange: () => { kept.kind = kind.value; redraw(); }});
    const token = el('input', {type: 'password', autocomplete: 'off', id: 'serverToken'}), secretHint = t(state.me.keysPersistent ? 'serverSecretSaved' : 'serverSecretMemory') + (kept.id ? ' ' + t('serverSecretKeep') : ''), main = program ? input('program', 'serverProgram', d.platform === 'win32' ? 'C:\\…\\index.js' : '/…/index.js') : input('url', 'serverUrl', 'https://', 'url');
    return el('div', {class: 'note'}, el('h4', null, t(kept.id ? 'memEdit' : 'serverNew')), programs && field(t('serverWhat'), kind), field(t(program ? 'serverProgram' : 'serverUrl'), main, program ? t('serverProgramHint') : undefined),
      program && field(`${t('serverArgs')} (${t('optional')})`, area('args', 'serverArgs'), t('serverWork', {work: '{work}'})), program && field(`${t('serverFolders')} (${t('optional')})`, area('folders', 'serverFolders'), t('serverFoldersHint')),
      program ? field(`${t('serverEnv')} (${t('optional')})`, area('env', 'serverEnv', 'API_KEY=…'), secretHint) : field(`${t('serverToken')} (${t('optional')})`, token, secretHint), field(`${t('serverName')} (${t('optional')})`, input('title', 'serverName')),
      el('div', {class: 'actions'}, el('button', {class: 'btn primary', type: 'button', id: 'serverAdd', onclick: () => {
        if (!main.value.trim()) { main.focus(); return; }
        const what = program ? {program: main.value.trim(), args: lines(kept.args), folders: lines(kept.folders).map(f => ({path: f.replace(/^\+\s*/, ''), write: f.startsWith('+')}))} : {url: main.value.trim()};
        const env = lines(kept.env), pairs = env.map(x => [x.slice(0, x.indexOf('=')).trim(), x.slice(x.indexOf('=') + 1).trim()]);
        if (env.some(x => x.indexOf('=') < 1)) { toast(tCode('err', 'invalid_program_env')); return; }
        connect({...(kept.id ? {id: kept.id} : {}), ...what}, {title: kept.title, ...(program ? env.length ? {env: Object.fromEntries(pairs)} : {} : token.value ? {token: token.value} : {})});
      }}, t('serverConnect')), el('button', {class: 'btn', type: 'button', onclick: () => { kept = blank(); redraw(); }}, t('cancel'))));
  }
  function connect(/** @type {any} */ what, /** @type {any} */ more) {
    return act(async () => {
      if (what.url && state.prefs.localOnly && !/^http:/.test(what.url)) throw new ApiError('privacy_local_only_violation', 0);
      const plan = await api('POST', '/api/tools/servers/plan', what), p = plan.program;
      const body = p ? [el('p', null, t('serverStartAsk')), el('pre', {class: 'tool-text', tabIndex: 0}, [p.program, ...p.args].join('\n')), el('p', {class: plan.level === 'os' ? 'hint' : 'notice bad'}, t('serverLevelHint.' + plan.level)), p.folders.length > 0 && el('p', null, t('serverFoldersAsk', {list: p.folders.map((/** @type {any} */ f) => `${f.path} (${t(f.write ? 'serverWrite' : 'serverReadOnly')})`).join(', ')}))].filter(x => x instanceof Node) : [t('serverAsk', {host: plan.host})];
      if (await ask({title: t('serverConnect'), small: !p, body, actions: [{label: t('cancel'), value: ''}, {label: t('serverConnect'), value: 'yes', kind: 'primary'}]}) !== 'yes') return;
      toast(t('verifyBusy'));
      const out = await api('POST', '/api/tools/servers', {...what, ...more, planId: plan.planId});
      kept = {...blank(), open: what.id ?? out.servers.at(-1)?.id ?? ''};
    });
  }
  function discover() { return act(async () => { kept.found = await api('GET', '/api/tools/servers/discover'); }); }
  function foundList() {
    const {found, isolation} = kept.found;
    return el('div', {class: 'note', id: 'serverFound'}, el('h4', null, t('serverFound', {n: found.length})), el('div', {class: 'hint'}, t(isolation.os ? 'serverLevelHint.os' : isolation.node ? 'serverLevelHint.node' : 'serverNoIsolation')), ...found.map((/** @type {any} */ x) => el('div', {class: 'note'}, el('div', {class: 'note-text'}, el('strong', null, x.title), ` (${x.from}) `, x.url ?? x.program ?? x.install ?? x.unsupported),
      x.envNames.length > 0 && el('div', {class: 'hint'}, t('serverNeeds', {names: x.envNames.join(', ')})), x.install && el('div', {class: 'hint'}, t('serverInstall', {name: x.install})), x.unsupported && el('div', {class: 'hint'}, t('serverUnsupported')),
      (x.url || x.program) && el('button', {class: 'link-btn', type: 'button', onclick: () => { kept = {...blank(), form: true, kind: x.program ? 'program' : 'http', title: x.title, url: x.url ?? '', program: x.program ?? '', args: (x.args ?? []).join('\n'), env: x.envNames.map((/** @type {string} */ n) => n + '=').join('\n')}; redraw(); }}, t('serverUse')))), !found.length && el('div', {class: 'hint'}, t('serverNoneFound')));
  }
}
const problem = (/** @type {unknown} */ e) => explain(e, id => id) + (e instanceof ApiError && typeof e.details?.detail === 'string' ? ` (${e.details.detail})` : '');

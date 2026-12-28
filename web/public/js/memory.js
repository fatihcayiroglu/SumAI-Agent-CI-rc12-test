// @ts-check
// Everything the user allowed to be remembered: see it, change it, take it out, take it along.
import {el, ask, toast} from './dom.js';
import {t, currentLang} from './i18n.js';
import {api, explain, ApiError} from './api.js';
import {state, savePrefs} from './state.js';
import {group, field, choose} from './settings.js';

const day = (/** @type {string} */ x) => new Date(x).toLocaleDateString(currentLang() === 'en' ? 'en-GB' : 'tr-TR');
/** Names what kind of data stopped a note, so the user can take it out. @param {unknown} e */
export const memoryProblem = e => e instanceof ApiError && e.code === 'sensitive_memory' ? t('memSensitive', {kinds: (e.details?.kinds ?? []).map((/** @type {string} */ k) => t('sens.' + k)).join(', ')}) : explain(e);
/** One click saves an offered sentence; nothing is kept without it. @param {string[]} texts */
export function offer(texts) {
  const box = el('div', {class: 'notice offer'});
  for (const text of texts) {
    const row = el('div', {class: 'offer-row'}, el('span', null, t('memOffer', {text})), el('button', {class: 'btn', type: 'button', onclick: async () => {
      try { await api('POST', '/api/memory', {text, scope: state.project ? 'project:' + state.project : 'all', source: 'chat', chat: state.chat}); row.replaceChildren(t('memSaved')); } catch (e) { toast(memoryProblem(e)); }
    }}, t('memRemember')), el('button', {class: 'link-btn', type: 'button', onclick: () => { row.remove(); if (!box.childElementCount) box.remove(); }}, t('memNo')));
    box.append(row);
  }
  return box;
}
/** @type {{find: string, draft: string}} */
let kept = {find: '', draft: ''};
export const forgetMemory = () => { kept = {find: '', draft: ''}; };

/** @param {{hooks: import('./workspace.js').WorkspaceHooks, redraw: () => void}} context */
export async function memoryTab({hooks, redraw}) {
  /** @type {any} */
  let m;
  try { m = await api('GET', '/api/memory'); } catch (e) { return [el('div', {class: 'notice bad', role: 'alert'}, explain(e))]; }
  state.me.memory = {enabled: m.enabled, projects: m.projects};
  if (!m.projects.some((/** @type {any} */ p) => p.id === state.project)) state.project = null;
  const act = async (/** @type {() => Promise<any>} */ work) => { try { await work(); redraw(); await hooks.refresh(); } catch (e) { toast(memoryProblem(e)); redraw(); } };
  const sure = async (/** @type {string} */ title, /** @type {string} */ text) => await ask({title, body: [text], actions: [{label: t('cancel'), value: ''}, {label: t('delete'), value: 'yes', kind: 'danger'}]}) === 'yes';
  const scopes = [{value: 'all', label: t('scope.all')}, ...m.projects.map((/** @type {any} */ p) => ({value: 'project:' + p.id, label: t('scope.project', {name: p.name})})), {value: 'chat:' + state.chat, label: t('scope.chat')}];
  const scopeName = (/** @type {string} */ s) => scopes.find(x => x.value === s)?.label ?? t('scope.otherChat');
  const on = el('input', {type: 'checkbox', id: 'memoryOn', checked: m.enabled, onchange: () => act(() => api('PUT', '/api/memory', {enabled: on.checked}))});
  const short = el('input', {type: 'checkbox', checked: state.prefs.compress, onchange: () => { state.prefs.compress = short.checked; savePrefs(); }});
  const nodes = [group(t('tabMemory'), t('memIntro'), el('label', {class: 'check'}, on, el('span', null, t('memOn'))), el('label', {class: 'check'}, short, el('span', null, t('memCompress'))), el('div', {class: 'hint'}, t('memCompressHint')))];
  if (m.enabled) nodes.push(projectPart(), addPart());
  if (m.enabled || m.items.length) nodes.push(listPart());
  return nodes;

  function projectPart() {
    const pick = choose([{value: '', label: t('memNoProject')}, ...m.projects.map((/** @type {any} */ p) => ({value: p.id, label: p.name}))], state.project ?? '', {id: 'memoryProject', onchange: () => {
      state.project = pick.value || null;
      const open = state.sessions[state.session];
      if (open) { open.project = state.project; hooks.saveChats(); }
      redraw();
    }}), name = el('input', {type: 'text', maxlength: 60, 'aria-label': t('memProjectName'), placeholder: t('memProjectName'), id: 'projectName'});
    return group(t('memProject'), t('memProjectHint'), field(t('memChatProject'), pick), el('form', {class: 'row-form', onsubmit: (/** @type {Event} */ e) => { e.preventDefault(); if (name.value.trim()) act(() => api('POST', '/api/memory/projects', {name: name.value})); }}, name, el('button', {class: 'btn', type: 'submit'}, t('memProjectAdd'))),
      state.project && el('div', {class: 'actions'}, el('button', {class: 'link-btn danger', type: 'button', onclick: async () => {
        const p = m.projects.find((/** @type {any} */ x) => x.id === state.project);
        if (await sure(t('memProjectDelete'), t('memProjectDeleteAsk', {name: p.name}))) await act(() => api('DELETE', '/api/memory/projects/' + p.id));
      }}, t('memProjectDelete'))));
  }
  function addPart() {
    const text = el('textarea', {id: 'memoryText', maxlength: m.limits.textChars, value: kept.draft, oninput: () => { kept.draft = text.value; }}), scope = choose(scopes, state.project ? 'project:' + state.project : 'all', {id: 'memoryScope'});
    const local = el('input', {type: 'checkbox'});
    let source = 'user';
    return group(t('memAdd'), t('memAddHint'), field(t('memNote'), text), field(t('memScope'), scope), el('label', {class: 'check'}, local, el('span', null, t('memLocal'))), el('div', {class: 'actions'},
      el('button', {class: 'btn primary', type: 'button', id: 'memorySave', onclick: () => { if (!text.value.trim()) { text.focus(); return; } act(async () => { await api('POST', '/api/memory', {text: text.value, scope: scope.value, localOnly: local.checked, source, chat: state.chat}); kept.draft = ''; }); }}, t('save')),
      state.history.length > 1 && el('button', {class: 'btn', type: 'button', onclick: async () => {
        try {
          const r = await api('POST', '/api/memory/summary', {history: state.history.slice(-200).map(x => ({role: x.role, content: x.content.slice(0, 8000)}))});
          text.value = kept.draft = r.text;
          scope.value = 'chat:' + state.chat;
          source = 'summary';
          text.focus();
        } catch (e) { toast(memoryProblem(e)); }
      }}, t('memSummary'))));
  }
  function listPart() {
    const box = el('div'), find = el('input', {type: 'search', value: kept.find, 'aria-label': t('memFind'), placeholder: t('memFind'), oninput: () => { kept.find = find.value; show(); }});
    const show = () => {
      const q = find.value.trim().toLocaleLowerCase('tr'), items = m.items.filter((/** @type {any} */ x) => !q || x.text.toLocaleLowerCase('tr').includes(q)).reverse();
      box.replaceChildren(...items.slice(0, 100).map(note), ...(items.length > 100 ? [el('div', {class: 'hint'}, t('memMore', {n: items.length - 100}))] : []), ...(items.length ? [] : [el('div', {class: 'hint'}, t('memEmpty'))]));
    };
    show();
    return group(t('memList', {n: m.items.length, max: m.limits.items}), null, m.items.length > 5 && find, box, el('div', {class: 'actions'},
      el('button', {class: 'btn', type: 'button', id: 'memoryExport', onclick: async () => {
        try {
          const url = URL.createObjectURL(new Blob([JSON.stringify(await api('GET', '/api/memory/export'), null, 2)], {type: 'application/json'})), a = el('a', {href: url, download: 'sumai-memory.json'});
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 10_000);
        } catch (e) { toast(explain(e)); }
      }}, t('memExport')),
      m.enabled && el('button', {class: 'btn', type: 'button', onclick: () => {
        const file = el('input', {type: 'file', accept: '.json,application/json', onchange: () => act(async () => {
          const f = file.files?.[0];
          if (!f) return;
          let data;
          try { data = f.size > 1_500_000 ? null : JSON.parse(await f.text()); } catch { data = null; }
          if (!data) throw new ApiError('invalid_memory_file', 0);
          const r = await api('POST', '/api/memory/import', data), refused = Object.values(r.refused).reduce((a, b) => a + /** @type {number} */ (b), 0);
          toast(t('memImported', {n: r.added, known: r.known, refused}));
        })});
        file.click();
      }}, t('memImport')),
      m.items.length > 0 && el('button', {class: 'btn danger', type: 'button', onclick: async () => { if (await sure(t('memClear'), t('memClearAsk'))) await act(() => api('DELETE', '/api/memory')); }}, t('memClear'))));
  }
  /** @param {any} x */
  function note(x) {
    const stale = !x.pinned && Date.now() - Date.parse(x.updatedAt) > m.limits.staleDays * 86_400_000;
    const put = (/** @type {any} */ change) => act(() => api('PUT', '/api/memory/notes/' + x.id, change));
    return el('div', {class: 'note', dataset: {note: x.id}}, el('div', {class: 'note-text'}, x.text), el('div', {class: 'tags'}, el('span', {class: 'tag'}, scopeName(x.scope)), x.pinned && el('span', {class: 'tag good'}, t('memPinned')), x.localOnly && el('span', {class: 'tag'}, t('memLocalTag')), stale && el('span', {class: 'tag warn'}, t('memStale')),
      x.conflicts.length > 0 && el('span', {class: 'tag warn'}, t('memConflict'))),
    el('div', {class: 'hint'}, `${t('memSource.' + x.source.kind)} · ${t('memCreated', {d: day(x.createdAt)})}${x.updatedAt === x.createdAt ? '' : ' · ' + t('memUpdated', {d: day(x.updatedAt)})}${x.expiresAt ? ' · ' + t('memExpires', {d: day(x.expiresAt)}) : ''}`),
    x.conflicts.length > 0 && el('div', {class: 'hint'}, t('memConflictHint', {text: m.items.find((/** @type {any} */ o) => o.id === x.conflicts[0])?.text ?? ''})),
    el('div', {class: 'note-actions'}, m.enabled && el('button', {class: 'link-btn', type: 'button', onclick: async () => {
      const text = el('textarea', {value: x.text, maxlength: m.limits.textChars, 'aria-label': t('memNote')});
      if (await ask({title: t('memEdit'), body: [el('div', {class: 'field'}, text)], actions: [{label: t('cancel'), value: ''}, {label: t('save'), value: 'yes', kind: 'primary'}]}) === 'yes' && text.value.trim() !== x.text) await put({text: text.value});
    }}, t('memEdit')), m.enabled && el('button', {class: 'link-btn', type: 'button', onclick: () => put({pinned: !x.pinned})}, t(x.pinned ? 'memUnpin' : 'memPin')), el('button', {class: 'link-btn danger', type: 'button', onclick: () => act(() => api('DELETE', '/api/memory/notes/' + x.id))}, t('delete'))));
  }
}

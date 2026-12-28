// @ts-check
import {el, ask, toast, dropDialog, icon} from './dom.js';
import {t} from './i18n.js';
import {api, explain} from './api.js';
import {state, savePrefs, provider, modelLabel, modelList, selected, sameModel, forgetBrowserData} from './state.js';
import {usd, number, seconds, interval} from './format.js';

/** @type {{consentFor: (providers: string[]) => Promise<any>, refresh: () => Promise<void>, changed: () => void, erased: () => void}} */
let hooks;
export const useSettingsHooks = (/** @type {typeof hooks} */ h) => { hooks = h; };
const problem = (/** @type {unknown} */ e) => toast(explain(e, p => provider(p).label));
/** Every tab is made of these, so all settings look and read alike.
 * @param {string} title @param {string | null} hint @param {...(Node | string | null | undefined | false)} children */
export const group = (title, hint, ...children) => el('section', {class: 'set-group'}, el('h3', null, title), hint && el('p', {class: 'hint'}, hint), ...children);
/** @param {string} label @param {Node} control @param {string} [hint] */
export const field = (label, control, hint) => el('label', {class: 'field'}, el('span', null, label), control, hint && el('span', {class: 'hint'}, hint), control instanceof HTMLInputElement && control.type === 'number' && el('span', {class: 'field-error', role: 'alert'}));
/** Says next to each number what is wrong with it, in the language of the page. @param {...HTMLInputElement} inputs @returns {boolean} all are usable */
function valid(...inputs) {
  for (const input of inputs) {
    const v = input.validity, range = {min: number(Number(input.min)), max: number(Number(input.max))};
    const text = v.valid ? '' : v.valueMissing && !v.badInput ? t('numMissing') : t(input.step === '1' ? 'numWhole' : 'numRange', range);
    input.setAttribute('aria-invalid', String(!v.valid));
    const note = input.closest('.field')?.querySelector('.field-error');
    if (note) note.textContent = text;
  }
  return inputs.every(i => i.validity.valid);
}
/** Typed but not saved. @param {ParentNode} root */
const changed = root => /** @type {(HTMLInputElement | HTMLTextAreaElement)[]} */ ([...root.querySelectorAll('input:not([type=checkbox]), textarea')]).filter(i => i.value !== i.defaultValue || i.validity.badInput);
export const hasUnsaved = () => { const box = document.getElementById('settingsDialog'); return !!box && changed(box).length > 0; };
/** @param {{value: string, label: string}[]} options @param {string} value @param {Record<string, any>} [props] */
export const choose = (options, value, props) => {
  const node = el('select', props ?? {}, ...options.map(o => el('option', {value: o.value}, o.label)));
  node.value = value;
  return node;
};
/** @param {string} key @param {number} min @param {number} max */
function prefNumber(key, min, max) {
  const prefs = /** @type {Record<string, any>} */ (state.prefs);
  const input = el('input', {type: 'number', name: key, required: true, inputMode: 'numeric', min: String(min), max: String(max), step: '1', value: String(prefs[key]), onchange: () => {
    if (!valid(input)) return;
    prefs[key] = Number(input.value);
    input.defaultValue = input.value;
    savePrefs();
    toast(t('saved'));
  }});
  return input;
}
/** @param {'retry' | 'confirmCost'} key @param {string} label */
const prefCheck = (key, label) => el('label', {class: 'check'}, el('input', {type: 'checkbox', checked: state.prefs[key], onchange: (/** @type {any} */ e) => { state.prefs[key] = e.target.checked; savePrefs(); toast(t('saved')); }}), el('span', null, label));

/** @param {(saved: Element) => void} redraw keeps what was typed outside of `saved` */
function keysTab(redraw) {
  const {me} = state;
  const rows = me.providers.filter((/** @type {any} */ p) => !p.local).map((/** @type {any} */ p) => {
    const input = el('input', {type: 'password', name: 'key-' + p.id, placeholder: t('keyPlaceholder'), autocomplete: 'off', spellcheck: false, 'aria-label': `${p.label} ${t('keyPlaceholder')}`});
    const form = el('form', {class: 'row-form', onsubmit: async (/** @type {SubmitEvent} */ e) => {
      e.preventDefault();
      const key = input.value.trim();
      input.value = '';
      if (!key) return;
      try {
        await api('PUT', '/api/keys/' + p.id, {key});
        toast(t('saved'));
        await hooks.refresh();
        redraw(form);
      } catch (error) { problem(error); }
    }}, input, el('button', {class: 'btn', type: 'submit'}, t('save')), p.key === 'user' && el('button', {class: 'btn danger', type: 'button', onclick: async () => {
      try { await api('DELETE', '/api/keys/' + p.id); toast(t('deleted')); await hooks.refresh(); redraw(form); } catch (error) { problem(error); }
    }}, t('delete')));
    const extra = p.id === 'custom' ? field(t('customHost'), choose([{value: '', label: t('customNone')}, ...me.customHosts.map((/** @type {string} */ h) => ({value: h, label: h}))], me.custom?.host ?? '', {onchange: async (/** @type {any} */ e) => {
      try { await api('PUT', '/api/settings', {custom: e.target.value ? {host: e.target.value} : null}); await hooks.refresh(); toast(t('saved')); } catch (error) { problem(error); }
    }}), t('customHint')) : null;
    return el('div', {class: 'key-row', dataset: {provider: p.id}}, el('div', {class: 'key-head'}, el('span', {class: 'provider-dot ' + p.id}), p.label, el('span', {class: 'tag ' + (p.key === 'missing' ? 'warn' : 'good')}, t({user: 'keyMine', operator: 'keyShared', missing: 'keyMissing'}[/** @type {'user'} */ (p.key)]))), form, extra);
  });
  return [group(t('tabKeys'), t('keysIntro'), el('div', {class: 'notice' + (me.keysPersistent ? '' : ' warn')}, t(me.keysPersistent ? 'keysVault' : 'keysMemory')), el('div', null, ...rows)), me.providers.some((/** @type {any} */ p) => p.local) && group(t('localTitle'), t('localNote'))];
}
/** @param {(saved: Element) => void} redraw */
function budgetTab(redraw) {
  const {me} = state, value = (/** @type {number | null} */ v) => v === null ? '' : String(v);
  const money = (/** @type {string} */ name, /** @type {number | null} */ v, /** @type {string} */ max, required = false) => el('input', {type: 'number', name, required, min: '0', max, step: 'any', inputMode: 'decimal', value: value(v)});
  const one = money('perRequest', me.budget.perRequestUsd, '1000'), day = money('daily', me.budget.dailyUsd, '100000');
  const read = (/** @type {HTMLInputElement} */ i) => i.value.trim() === '' ? null : Number(i.value);
  const models = [...modelList(), ...me.models].filter((m, i, all) => !provider(m.provider).local && all.findIndex(x => sameModel(x, m)) === i);
  const pick = choose(models.map((m, i) => ({value: String(i), label: modelLabel(m)})), '0', {name: 'rateModel'}), rateIn = money('rateIn', null, '100000', true), rateOut = money('rateOut', null, '100000', true);
  const saveRate = async (/** @type {boolean} */ clear) => {
    if (!clear && !valid(rateIn, rateOut)) return;
    const m = models[Number(pick.value)];
    try {
      await api('PUT', '/api/settings', {rate: {provider: m.provider, model: m.model, inputUsdPerMillion: clear ? null : read(rateIn), outputUsdPerMillion: clear ? null : read(rateOut)}});
      toast(t(clear ? 'deleted' : 'saved'));
      await hooks.refresh();
      redraw(rates);
    } catch (e) { problem(e); }
  };
  const rates = group(t('ratesTitle'), t('ratesHint'), field(t('thModel'), pick), el('div', {class: 'grid2'}, field(t('rateIn'), rateIn), field(t('rateOut'), rateOut)),
    el('div', {class: 'actions'}, el('button', {class: 'btn primary', type: 'button', onclick: () => saveRate(false)}, t('save')), el('button', {class: 'btn danger', type: 'button', onclick: () => saveRate(true)}, t('delete'))));
  const form = el('form', {class: 'dlg-form', id: 'budgetForm', noValidate: true, onsubmit: async (/** @type {SubmitEvent} */ e) => {
    e.preventDefault();
    if (!valid(one, day)) return;
    try { await api('PUT', '/api/settings', {budget: {perRequestUsd: read(one), dailyUsd: read(day)}}); toast(t('saved')); await hooks.refresh(); redraw(form); } catch (error) { problem(error); }
  }}, el('div', {class: 'grid2'}, field(t('budgetRequest'), one), field(t('budgetDaily'), day)), el('div', {class: 'actions'}, el('button', {class: 'btn primary', type: 'submit'}, t('save'))));
  return [
    group(t('budgetTitle'), t('budgetHint'), form,
    el('div', {class: 'notice'}, `${t('budgetSpent')}: ${usd(me.spentTodayUsd)} · ${t('budgetCalls')}: ${number(me.usageToday.calls)}`, me.usageToday.uncertainCalls > 0 && ` · ${t('budgetUncertain')}: ${me.usageToday.uncertainCalls}`, me.usageToday.unpricedCalls > 0 && ` · ${t('budgetUnpriced')}: ${me.usageToday.unpricedCalls}`)),
    group(t('limitsTitle'), t('autoSaved'), el('div', {class: 'grid2'}, field(t('maxTokens'), prefNumber('maxTokens', 16, 2048)), field(t('timeoutSec'), prefNumber('timeoutSec', 1, 120))),
    prefCheck('confirmCost', t('confirmCost'))),
    rates,
  ];
}
const routingTab = () => [
  group(t('retryTitle'), t('autoSaved'), prefCheck('retry', t('retry'))),
  group(t('thresholdsTitle'), t('routingHint'), el('div', {class: 'grid2'}, field(t('minAccuracy'), prefNumber('minAccuracyPercent', 1, 100)), field(t('maxP95'), prefNumber('maxP95LatencyMs', 100, 120_000)), field(t('maxTargets'), prefNumber('maxTargets', 1, 6))),
  el('div', {class: 'notice'}, t('qualifiedHint'))),
];
/** In a narrow window each row turns into a card with its headings beside the values; the roles keep it a table for screen readers.
 * @param {string[]} heads @param {(string | Node)[][]} rows @param {string} empty */
export const table = (heads, rows, empty) => rows.length ? el('div', {class: 'table-wrap', tabIndex: 0, role: 'group', 'aria-label': t('table')}, el('table', {class: 'cards', role: 'table'}, el('thead', {role: 'rowgroup'}, el('tr', {role: 'row'}, ...heads.map(h => el('th', {scope: 'col', role: 'columnheader'}, t(h))))), el('tbody', {role: 'rowgroup'}, ...rows.map(r => el('tr', {role: 'row'}, ...r.map((c, i) => el('td', {role: 'cell', dataset: {label: t(heads[i])}}, c))))))) : el('div', {class: 'notice'}, t(empty));

/** @param {string} text @returns {{question: string, answer: string}[]} */
export function parseCases(text) {
  return text.split('\n').map((line, i) => ({line: line.trim(), n: i + 1})).filter(x => x.line).map(({line, n}) => {
    const at = line.lastIndexOf('|'), question = line.slice(0, at).trim(), answer = line.slice(at + 1).trim();
    if (at < 1 || !question || !answer) throw new Error(t('evalInvalid', {n}));
    return {question, answer};
  });
}
const rest = (/** @type {number} */ ms) => new Promise(resolve => { setTimeout(resolve, ms); });

/** @param {(saved: Element) => void} redraw */
function evidenceTab(redraw) {
  const e = state.evidence, min = e.minSamples;
  const accuracy = e.accuracy.map((/** @type {any} */ r) => { const i = r.interval95 && interval(r.interval95); return [modelLabel(r), t('task.' + r.task), t('difficulty.' + r.difficulty), r.sufficient ? `${r.correct}/${r.cases}` : el('span', {class: 'hint'}, `${r.correct}/${r.cases}`), i ? `${i.lo}–${i.hi}%` : t('insufficient', {n: r.cases, min})]; });
  const performance = e.performance.map((/** @type {any} */ r) => [modelLabel(r), t('task.' + r.task), r.recent.sufficient ? `${r.recent.complete}/${r.recent.attempted}` : t('insufficient', {n: r.recent.attempted, min}), !r.recent.sufficient ? t('insufficient', {n: r.recent.attempted, min}) : r.recent.p95LatencyMs === null ? t('unknown') : t('sec', {v: seconds(r.recent.p95LatencyMs)}),
    r.completionDropDetected ? el('span', {class: 'tag bad'}, t('trendDrop')) : r.latencyIncreaseDetected ? el('span', {class: 'tag warn'}, t('trendSlow')) : r.recent.sufficient && r.baseline.sufficient ? t('trendOk') : t('trendUnknown')]);
  const cases = el('textarea', {placeholder: t('evalPlaceholder'), id: 'evalCases', name: 'cases'}), status = el('div', {class: 'hint', role: 'status'});
  const kind = choose([{value: 'number', label: t('evalNumber')}, {value: 'exact-text', label: t('evalText')}], 'number', {name: 'evalKind'});
  const task = choose(['math', 'general', 'code', 'writing', 'analysis'].map(v => ({value: v, label: t('task.' + v)})), 'math', {name: 'evalTask'});
  const difficulty = choose(['simple', 'standard', 'complex'].map(v => ({value: v, label: t('difficulty.' + v)})), 'standard', {name: 'evalDifficulty'});
  const run = el('button', {class: 'btn primary', type: 'button', id: 'evalRun', onclick: async () => {
    status.textContent = '';
    /** @type {ReturnType<typeof parseCases>} */
    let list;
    try { list = parseCases(cases.value); } catch (error) { status.textContent = /** @type {Error} */ (error).message; return; }
    const targets = selected();
    if (!list.length || !targets.length) { status.textContent = t(targets.length ? 'evalHint' : 'modelReq'); return; }
    if (list.length > 50) { status.textContent = t('evalMax'); return; }
    run.disabled = true;
    try {
      const cloud = [...new Set(targets.map(x => x.provider).filter(p => !provider(p).local))], consent = cloud.length ? await hooks.consentFor(cloud) : undefined;
      if (consent === null) { status.textContent = t('consentDenied'); return; }
      const body = (/** @type {{question: string, answer: string}} */ c) => ({question: c.question, targets, strategy: 'parallel', task: task.value, difficulty: difficulty.value, lang: document.documentElement.lang, maxTokens: state.prefs.maxTokens,
        timeoutMs: state.prefs.timeoutSec * 1000, recordEvaluation: true, localOnly: state.prefs.localOnly, check: kind.value === 'number' ? {kind: 'number', expected: Number(c.answer.replace(',', '.'))} : {kind: 'exact-text', expected: c.answer}, ...(consent ? {consent} : {})});
      // Price the first question before anything is sent; every later one is planned again anyway.
      const sample = await api('POST', '/api/plan', body(list[0])), total = sample.estimatedUsd === null ? null : sample.estimatedUsd * list.length;
      if (await ask({title: t('evalTitle'), body: [t('evalConfirm', {n: list.length, m: targets.length, cost: total === null ? t('unknown') : '≈ ' + usd(total)})], actions: [{label: t('cancel'), value: ''}, {label: t('yes'), value: 'yes', kind: 'primary'}]}) !== 'yes') return;
      let ok = 0, bad = 0;
      for (let i = 0; i < list.length; i++) {
        for (let tries = 0; ; tries++) {
          try {
            const plan = await api('POST', '/api/plan', body(list[i]));
            const out = await api('POST', '/api/chat', {...body(list[i]), planId: plan.planId});
            ok += out.labels?.length ?? 0;
            break;
          } catch (error) {
            const {code, details} = /** @type {any} */ (error);
            if (code === 'rate_limited' && tries < 3) { await rest(((details?.retryAfterSeconds ?? 5) + 1) * 1000); continue; }
            if (code !== 'duplicate_case') { status.textContent = explain(error, p => provider(p).label); throw error; }
            bad++;
            break;
          }
        }
        status.textContent = t('evalProgress', {i: i + 1, n: list.length});
      }
      toast(t('evalDone', {ok, bad}));
      await hooks.refresh();
      redraw(/** @type {Element} */ (cases.parentElement));
    } catch (error) { if (!status.textContent || !/** @type {any} */ (error)?.code) status.textContent = explain(error); else status.textContent = explain(error, p => provider(p).label); await hooks.refresh(); } finally { run.disabled = false; }
  }}, t('evalRun'));
  return [group(t('accuracyTable'), t('evidenceIntro', {min}), table(['thModel', 'thTask', 'thDiff', 'thCorrect', 'thInterval'], accuracy, 'noEvidence')),
    group(t('performanceTable'), t('performanceHint'), table(['thModel', 'thTask', 'thComplete', 'thP95', 'thTrend'], performance, 'noPerformance')),
    group(t('evalTitle'), t('evalHint'), el('label', {class: 'field'}, el('span', {class: 'sr-only'}, t('evalTitle')), cases),
    el('div', {class: 'grid2'}, field(t('evalKind'), kind), field(t('task'), task), field(t('difficulty'), difficulty)), el('div', {class: 'actions'}, run, status))];
}
/** @param {(saved: Element) => void} redraw @param {() => void} close */
function privacyTab(redraw, close) {
  const list = state.prefs.consent;
  return [group(t('consentsTitle'), t('privacyIntro'),
    list.length ? el('ul', {class: 'consents'}, ...list.map(p => el('li', null, el('span', {class: 'provider-dot ' + p}), el('span', null, provider(p).label), el('button', {class: 'link-btn danger', 'aria-label': `${t('revoke')}: ${provider(p).label}`, type: 'button', onclick: () => { state.prefs.consent = list.filter(x => x !== p); savePrefs(); redraw(document.body); }}, t('revoke'))))) : el('div', {class: 'notice'}, t('privacyNone'))),
    group(t('storedTitle'), t('privacyStored'), el('div', {class: 'actions'}, el('button', {class: 'btn danger', type: 'button', id: 'eraseBtn', onclick: async () => {
      const answer = await ask({title: t('eraseAll'), body: [t('eraseConfirm')], actions: [{label: t('cancel'), value: ''}, {label: t('eraseServer'), value: 'server', kind: 'danger'}, {label: t('eraseBoth'), value: 'both', kind: 'danger'}]});
      if (!answer) return;
      try {
        await api('DELETE', '/api/data');
        if (answer === 'both') { forgetBrowserData(); hooks.erased(); }
        toast(t('deleted'));
        await hooks.refresh();
        close();
      } catch (e) { problem(e); }
    }}, t('eraseAll'))))];
}
const TABS = {keys: 'tabKeys', budget: 'tabBudget', routing: 'tabRouting', evidence: 'tabEvidence', privacy: 'tabPrivacy'};
/** @param {string} [first] */
export async function openSettings(first = 'keys') {
  try { await hooks.refresh(); } catch (e) { problem(e); return; }
  let current = Object.hasOwn(TABS, first) ? first : 'keys';
  const body = el('div', {class: 'dlg-body', role: 'tabpanel', id: 'settingsPanel', tabIndex: 0}), box = el('dialog', {id: 'settingsDialog', class: 'tabbed', 'aria-label': t('settings')});
  /** @param {Element} saved */
  const draw = saved => {
    // Saving one thing must not lose what is typed next to it.
    const typed = new Set(changed(body)), kept = /** @type {HTMLInputElement[]} */ ([...body.querySelectorAll('[name]')]).filter(i => !saved.contains(i) && (i.localName === 'select' || typed.has(i))).map(i => [i.name, i.value]);
    const make = /** @type {Record<string, () => any[]>} */ ({keys: () => keysTab(draw), budget: () => budgetTab(draw), routing: routingTab, evidence: () => evidenceTab(draw), privacy: () => privacyTab(draw, () => box.close())});
    body.replaceChildren(...make[current]().filter(Boolean));
    for (const i of /** @type {NodeListOf<HTMLInputElement>} */ (body.querySelectorAll('input:not([type=checkbox]), textarea'))) i.defaultValue = i.value;
    for (const [name, value] of kept) { const i = /** @type {HTMLInputElement | null} */ (body.querySelector(`[name="${name}"]`)); if (i) i.value = value; }
    for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (tabs.querySelectorAll('[role=tab]'))) {
      const on = b.dataset.tab === current;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on) body.setAttribute('aria-labelledby', b.id);
      // Redrawing after a save removed the pressed button; keep the keyboard inside the dialog.
      if (on && box.open && !box.contains(document.activeElement)) b.focus();
    }
  };
  const leave = async () => !changed(body).length || await ask({title: t('unsavedTitle'), body: [t('unsavedText')], actions: [{label: t('unsavedLeave'), value: 'leave', kind: 'danger'}, {label: t('unsavedStay'), value: '', kind: 'primary'}]}) === 'leave';
  const close = async () => { if (await leave()) box.close(); };
  const go = async (/** @type {string} */ id) => {
    if (id === current || !await leave()) return;
    current = id;
    draw(body);
    body.scrollTop = 0;
  };
  const tabs = el('div', {class: 'tabs', role: 'tablist', 'aria-label': t('settings'), onkeydown: async (/** @type {KeyboardEvent} */ e) => {
    const all = Object.keys(TABS), at = all.indexOf(current), next = {ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: all.length - 1}[e.key];
    if (next === undefined) return;
    e.preventDefault();
    await go(all[(next + all.length) % all.length]);
    /** @type {HTMLElement} */ (tabs.querySelector('[aria-selected=true]')).focus();
  }}, ...Object.entries(TABS).map(([id, label]) => el('button', {class: 'tab', role: 'tab', type: 'button', id: 'tab-' + id, 'aria-controls': 'settingsPanel', dataset: {tab: id}, onclick: () => go(id)}, t(label))));
  box.append(el('div', {class: 'dlg-head'}, el('h2', null, t('settings')), el('button', {class: 'icon-btn', type: 'button', 'aria-label': t('close'), onclick: close}, icon('close'))), tabs, body);
  box.addEventListener('close', () => { dropDialog(box); hooks.changed(); });
  box.addEventListener('cancel', e => { if (e.target === box && changed(body).length) { e.preventDefault(); close(); } });
  document.body.append(box);
  draw(body);
  box.showModal();
}
export async function openAddModel() {
  const {me} = state;
  const known = el('select'), id = el('input', {type: 'text', spellcheck: false, autocomplete: 'off', maxlength: 128}), info = el('div', {class: 'hint'});
  const pick = choose(me.providers.map((/** @type {any} */ p) => ({value: p.id, label: `${p.label}${p.key === 'missing' ? ' · ' + t('keyMissing') : ''}`})), me.providers[0].id);
  const show = () => {
    const m = me.models.find((/** @type {any} */ x) => x.provider === pick.value && x.model === id.value);
    info.textContent = provider(pick.value).local ? t('free') : m?.price ? t('priceOf', {in: number(m.price.input), out: number(m.price.output)}) + ` · ${m.price.checkedOn}` : t('priceUnknown');
  };
  const fill = () => {
    const list = me.models.filter((/** @type {any} */ m) => m.provider === pick.value);
    known.replaceChildren(...list.map((/** @type {any} */ m) => el('option', {value: m.model}, m.label + (m.shutdownOn ? ` · ${t('retiring', {date: m.shutdownOn})}` : ''))));
    knownField.hidden = !list.length;
    id.value = list[0]?.model ?? '';
    show();
  };
  const knownField = field(t('knownModels'), known);
  pick.addEventListener('change', fill);
  known.addEventListener('change', () => { id.value = known.value; show(); });
  id.addEventListener('input', show);
  fill();
  if (await ask({title: t('addModelTitle'), body: [field(t('provider'), pick), knownField, field(t('modelId'), id, t('modelIdHint')), info], actions: [{label: t('cancel'), value: ''}, {label: t('add'), value: 'add', kind: 'primary'}]}) !== 'add') return;
  const model = id.value.trim(), list = modelList();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,127}$/.test(model) || model.includes('..')) { toast(t('err.invalid_model')); return; }
  const added = {provider: pick.value, model}, existing = list.find(m => sameModel(m, added)), room = list.filter(m => m.on).length < 6;
  if (existing) existing.on = existing.on || room;
  else list.push({...added, on: room});
  if (!room) toast(t('modelMax'));
  savePrefs();
  hooks.changed();
}

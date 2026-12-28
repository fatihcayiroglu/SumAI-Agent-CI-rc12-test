// @ts-check
// What the user liked, next to what was measured. Three separate columns, never one score.
import {el, ask, toast} from './dom.js';
import {t} from './i18n.js';
import {api, explain} from './api.js';
import {state, modelLabel, sameModel} from './state.js';
import {group, table} from './settings.js';
import {interval, seconds} from './format.js';

/** @param {{hooks: import('./workspace.js').WorkspaceHooks, redraw: () => void}} context */
export async function learningTab({hooks, redraw}) {
  /** @type {any} */
  let v;
  try { v = await api('GET', '/api/learning'); } catch (e) { return [el('div', {class: 'notice bad', role: 'alert'}, explain(e))]; }
  const act = async (/** @type {() => Promise<any>} */ work) => { try { await work(); await hooks.refresh(); } catch (e) { toast(explain(e)); } redraw(); };
  const on = el('input', {type: 'checkbox', id: 'learnOn', checked: v.enabled, onchange: () => act(async () => { state.me.learning = (await api('PUT', '/api/learning', {enabled: on.checked})).enabled; })});
  const rows = v.tasks.map((/** @type {any} */ task) => {
    /** @type {any[]} */
    const models = [];
    for (const r of [...task.preferences, ...task.accuracy, ...task.performance]) if (!models.some(m => sameModel(m, r))) models.push(r);
    return el('section', null, el('h4', null, t('task.' + task.task)), table([t('learnModel'), t('learnTaste'), t('learnAccuracy'), t('learnSpeed')], models.map(m => {
      const like = task.preferences.find((/** @type {any} */ x) => sameModel(x, m)), speed = task.performance.find((/** @type {any} */ x) => sameModel(x, m)), measured = task.accuracy.filter((/** @type {any} */ x) => sameModel(x, m) && x.sufficient);
      return [modelLabel(m), !like ? '—' : like.sufficient ? t('learnRange', {up: like.liked, down: like.disliked, ...interval(like.interval95)}) : t('learnFew', {up: like.liked, down: like.disliked}),
        measured.map((/** @type {any} */ x) => `${t('difficulty.' + x.difficulty)}: ${interval(x.interval95).lo}–${interval(x.interval95).hi}%`).join(' · ') || t('learnNone'),
        speed?.recent.sufficient ? `${speed.recent.complete}/${speed.recent.attempted}${speed.recent.p95LatencyMs === null ? '' : ' · ' + t('sec', {v: seconds(speed.recent.p95LatencyMs)})}` : t('insufficient', {n: speed?.recent.attempted ?? 0, min: v.minSamples})];
    }), ''));
  });
  return [
    group(t('tabLearning'), t('learnIntro'), el('label', {class: 'check'}, on, el('span', null, t('learnOn'))), el('div', {class: 'hint'}, t('learnCount', {n: v.votes})), el('div', {class: 'hint'}, t('learnRules', {days: v.rules.minDays, cap: v.rules.maxVotesPerDay, half: v.rules.halfLifeDays})), el('div', {class: 'hint'}, t('learnUse'))),
    ...(rows.length ? rows : [el('div', {class: 'hint'}, t('learnEmpty'))]),
    el('div', {class: 'actions'}, el('button', {class: 'btn danger', type: 'button', id: 'learnReset', onclick: async () => {
      if (await ask({title: t('learnReset'), body: [t('learnResetAsk')], actions: [{label: t('cancel'), value: ''}, {label: t('learnReset'), value: 'yes', kind: 'danger'}]}) === 'yes') await act(() => api('DELETE', '/api/learning'));
    }}, t('learnReset'))),
  ];
}

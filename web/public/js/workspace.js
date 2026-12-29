// @ts-check
// The workspace dialog: tools that go beyond one question and one answer.
import {el, ask, dropDialog, icon} from './dom.js';
import {t} from './i18n.js';
import {learningTab} from './learning.js';
import {memoryTab, forgetMemory} from './memory.js';
import {toolsTab, forgetTools} from './tools.js';
import {flowsTab, forgetFlows} from './flows.js';
import {taskTab, taskBusy, stopTask, forgetTasks} from './tasks.js';
import {teamTab, teamBusy, stopTeam, forgetTeam} from './team.js';

/** @typedef {{consentFor: (providers: string[]) => Promise<any>, refresh: () => Promise<void>, saveChats: () => void, insert: (text: string) => void, addAnswer: (question: string, text: string, model: import('./state.js').Model) => boolean}} WorkspaceHooks */
/** @type {WorkspaceHooks} */
let hooks;
export const useWorkspaceHooks = (/** @type {WorkspaceHooks} */ h) => { hooks = h; };
export const workspaceBusy = () => teamBusy() || taskBusy();
export const forgetWorkspace = () => { forgetTeam(); forgetTasks(); forgetMemory(); forgetTools(); forgetFlows(); };

/** @type {Record<string, {label: string, draw: (context: {hooks: WorkspaceHooks, close: () => void, redraw: () => void}) => (Node | null | false)[] | Promise<(Node | null | false)[]>}>} */
const TABS = {
  team: {label: 'tabTeam', draw: teamTab},
  task: {label: 'tabTask', draw: taskTab},
  tools: {label: 'tabTools', draw: toolsTab},
  flows: {label: 'tabFlows', draw: flowsTab},
  memory: {label: 'tabMemory', draw: memoryTab},
  learning: {label: 'tabLearning', draw: learningTab},
};
/** @param {string} [first] */
export async function openWorkspace(first = 'team') {
  let current = first;
  const panel = el('div', {class: 'dlg-body', role: 'tabpanel', id: 'workspacePanel', tabIndex: 0}), box = el('dialog', {id: 'workspaceDialog', class: 'tabbed', 'aria-label': t('workspace')});
  const draw = async () => {
    const shown = current, body = await TABS[current].draw({hooks, close: () => box.close(), redraw: draw});
    if (shown !== current) return; // another tab was opened while this one loaded
    panel.replaceChildren(...body.filter(x => x instanceof Node));
    for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (tabs.querySelectorAll('[role=tab]'))) {
      const on = b.dataset.tab === current;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on) panel.setAttribute('aria-labelledby', b.id);
      if (on && box.open && !box.contains(document.activeElement)) b.focus();
    }
  };
  const go = async (/** @type {string} */ id) => { if (id === current) return; current = id; await draw(); panel.scrollTop = 0; };
  const close = async () => {
    if (workspaceBusy()) {
      if (await ask({title: t('workspace'), body: [t('teamStopAsk')], actions: [{label: t('teamStopClose'), value: 'stop', kind: 'danger'}, {label: t('teamKeep'), value: '', kind: 'primary'}]}) !== 'stop') return;
      stopTeam();
      stopTask();
    }
    box.close();
  };
  const tabs = el('div', {class: 'tabs', role: 'tablist', 'aria-label': t('workspace'), onkeydown: async (/** @type {KeyboardEvent} */ e) => {
    const all = Object.keys(TABS), at = all.indexOf(current), next = {ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: all.length - 1}[e.key];
    if (next === undefined) return;
    e.preventDefault();
    await go(all[(next + all.length) % all.length]);
    /** @type {HTMLElement} */ (tabs.querySelector('[aria-selected=true]')).focus();
  }}, ...Object.entries(TABS).map(([id, tab]) => el('button', {class: 'tab', role: 'tab', type: 'button', id: 'wtab-' + id, 'aria-controls': 'workspacePanel', dataset: {tab: id}, onclick: () => go(id)}, t(tab.label))));
  box.append(el('div', {class: 'dlg-head'}, el('h2', null, t('workspace')), el('button', {class: 'icon-btn', type: 'button', 'aria-label': t('close'), onclick: close}, icon('close'))), tabs, panel);
  box.addEventListener('close', () => dropDialog(box));
  box.addEventListener('cancel', e => { if (e.target === box && workspaceBusy()) { e.preventDefault(); close(); } });
  document.body.append(box);
  await draw();
  box.showModal();
}

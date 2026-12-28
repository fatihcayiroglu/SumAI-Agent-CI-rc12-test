// @ts-check
/** Builds an element. Children are nodes or plain text, so text can never become markup.
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag @param {Record<string, any> | null} [props] @param {...(Node | string | null | undefined | false)} children
 * @returns {HTMLElementTagNameMap[K]} */
export function el(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key in node && !['list', 'form'].includes(key)) /** @type {any} */ (node)[key] = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}
const SVG = 'http://www.w3.org/2000/svg';
/** One of the drawings at the top of index.html; the button around it carries the name. @param {string} name */
export function icon(name) {
  const svg = document.createElementNS(SVG, 'svg'), use = document.createElementNS(SVG, 'use');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}
/** @param {string} id @returns {any} */
export const $ = id => document.getElementById(id);

/** @type {ReturnType<typeof setTimeout> | undefined} */
let toastTimer;
/** @type {HTMLElement | null} */
let toastBox = null;
/** Closing a dialog must not take a visible note with it. @param {HTMLDialogElement} box */
export function dropDialog(box) { if (toastBox && box.contains(toastBox)) document.body.append(toastBox); box.remove(); }
/** What lies on top now: the last opened dialog, or the page. */
const topLayer = () => [...document.querySelectorAll('dialog:modal')].at(-1) ?? document.body;
/** @param {string} text @returns {Promise<boolean>} */
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* plain http, or not allowed */ }
  const area = el('textarea', {class: 'sr-only', value: text, readOnly: true}), back = document.activeElement;
  topLayer().append(area);
  area.select();
  let done = false;
  try { done = document.execCommand('copy'); } catch { /* not supported */ }
  area.remove();
  if (back instanceof HTMLElement) back.focus();
  return done;
}
/** @param {string} text */
export function toast(text) {
  toastBox ??= $('toast');
  const box = /** @type {HTMLElement} */ (toastBox);
  // An open dialog covers the page and silences it for screen readers, so the note goes inside.
  topLayer().append(box);
  box.textContent = text;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 5000);
}
/** @typedef {{label: string, value: string, kind?: string}} DialogAction */
/** A modal that resolves to the pressed button's value, or null when dismissed.
 * @param {{title: string, body: (Node | string)[], actions: DialogAction[], small?: boolean, wide?: boolean}} options @returns {Promise<string | null>} */
export function ask({title, body, actions, small = true, wide = false}) {
  return new Promise(resolve => {
    const box = el('dialog', {class: wide ? 'wide' : small ? 'small' : '', 'aria-label': title},
      el('div', {class: 'dlg-head'}, el('h2', null, title)), el('div', {class: 'dlg-body'}, ...body),
      el('div', {class: 'dlg-foot'}, ...actions.map(a => el('button', {class: 'btn ' + (a.kind ?? ''), type: 'button', dataset: {action: a.value}, onclick: () => box.close(a.value)}, a.label))));
    box.addEventListener('close', () => { dropDialog(box); resolve(box.returnValue || null); });
    document.body.append(box);
    box.showModal();
  });
}

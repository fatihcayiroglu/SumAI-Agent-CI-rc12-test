// @ts-check
// A Markdown subset rendered straight to DOM nodes. Model output is untrusted, so no HTML string
// is ever parsed: a "<script>" in an answer is shown as those characters.
import {el, copyText} from './dom.js';
import {t} from './i18n.js';

const URL_PART = '(?:[^\\s()<>]|\\([^\\s()<>]*\\)){1,2000}';
const INLINE = new RegExp([
  '`([^`\\n]+)`', // 1 code
  '\\\\\\((.+?)\\\\\\)', // 2 \( math \)
  '\\$\\$([^$\\n]+)\\$\\$', // 3 $$ math $$ inside a line
  '(?<![\\\\$\\w])\\$(?![\\s$])([^$\\n]*?[^\\s$\\\\])\\$(?![\\w$])', // 4 $math$, but not "$5 and $10"
  '\\*\\*([^\\n]+?)\\*\\*', // 5 bold
  '\\*([^*\\s](?:[^*\\n]*[^*\\s])?)\\*', // 6 italic
  '~~([^~\\n]+)~~', // 7 struck through
  `\\[([^\\]\\n]{1,300})\\]\\((https?:\\/\\/${URL_PART})\\)`, // 8, 9 link
  `(?<![\\w/])(https?:\\/\\/${URL_PART})`, // 10 bare address
].join('|'), 'g');
/** @param {string} href @param {string} text */
const link = (href, text) => el('a', {href, target: '_blank', rel: 'noopener noreferrer nofollow', title: href}, text);

/** KaTeX builds the formula as MathML nodes. It is loaded only when an answer contains one, and
 * until then, or when the formula is broken, the formula's source is shown.
 * @param {string} source @param {boolean} display */
function math(source, display) {
  const node = el(display ? 'div' : 'span', {class: display ? 'math block' : source.length > 24 ? 'math wide' : 'math', ...(display ? {tabIndex: 0} : {})}, source);
  // @ts-ignore served by this server from its own packages
  import('/vendor/katex.mjs').then(({default: katex}) => {
    try { katex.render(source, node, {displayMode: display, output: 'mathml', throwOnError: true, strict: false, trust: false, maxExpand: 200, maxSize: 20}); } catch { node.textContent = source; }
  }).catch(() => { /* keeps the source */ });
  return node;
}
/** @param {string} text @param {Node} into */
function inline(text, into) {
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    let length = m[0].length;
    if (m.index > at) into.appendChild(document.createTextNode(text.slice(at, m.index)));
    if (m[1] !== undefined) into.appendChild(el('code', null, m[1]));
    else if (m[2] ?? m[3] ?? m[4]) into.appendChild(math(m[2] ?? m[3] ?? m[4], false));
    else if (m[5] !== undefined) { const strong = el('strong'); inline(m[5], strong); into.appendChild(strong); } else if (m[6] !== undefined) into.appendChild(el('em', null, m[6]));
    else if (m[7] !== undefined) into.appendChild(el('s', null, m[7]));
    else if (m[8] !== undefined) into.appendChild(link(m[9], m[8]));
    else {
      const href = m[10].replace(/[.,;:!?'"*]+$/, ''); // the sentence's own punctuation
      into.appendChild(link(href, href));
      length = href.length;
    }
    at = m.index + length;
  }
  if (at < text.length) into.appendChild(document.createTextNode(text.slice(at)));
}
/** @param {'p' | 'h3' | 'h4' | 'blockquote' | 'th' | 'td'} tag @param {string} text */
const block = (tag, text) => { const node = el(tag); inline(text, node); return node; };

/** @param {string} code @param {string} language */
function codeBlock(code, language) {
  const button = el('button', {class: 'copy-btn', type: 'button', 'aria-label': t('copyCode'), onclick: async () => {
    button.textContent = t(await copyText(code) ? 'copied' : 'copyFailed');
    setTimeout(() => { button.textContent = t('copy'); }, 2000);
  }}, t('copy'));
  // The box scrolls sideways, so it must be reachable by keyboard.
  return el('div', {class: 'code-block'}, el('div', {class: 'code-head'}, el('span', null, language || t('code')), button),
    el('pre', {tabIndex: 0, role: 'group', 'aria-label': language ? `${t('code')}: ${language}` : t('code')}, el('code', null, code)));
}

/** The cells of one table row; "\|" is a plain character. @param {string} line */
const cells = line => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replaceAll('\\|', '|'));
/** @param {string[]} lines @param {number} at @returns {boolean} */
const tableAt = (lines, at) => lines[at].includes('|') && at + 1 < lines.length && lines[at + 1].includes('|') && cells(lines[at + 1]).every(c => /^:?-+:?$/.test(c)) && cells(lines[at]).length === cells(lines[at + 1]).length;
/** @param {string[]} lines */
function table([head, rule, ...rows]) {
  const right = cells(rule).map(c => /^-+:$/.test(c));
  const row = (/** @type {'th' | 'td'} */ tag, /** @type {string} */ text) => { const own = cells(text); return el('tr', null, ...right.map((r, k) => { const cell = block(tag, own[k] ?? ''); if (r) cell.className = 'num'; if (tag === 'th') cell.setAttribute('scope', 'col'); return cell; })); };
  return el('div', {class: 'table-wrap', tabIndex: 0, role: 'group', 'aria-label': t('table')}, el('table', null, el('thead', null, row('th', head)), el('tbody', null, ...rows.map(r => row('td', r)))));
}

const ITEM = /^(\s*)(?:([-*•+])|(\d{1,9})[.)])\s+(.+)$/;
const indentOf = (/** @type {string} */ line) => /^\s*/.exec(line.replaceAll('\t', '    '))?.[0].length ?? 0;
const MAX_DEPTH = 6;

/** @param {string} source @returns {DocumentFragment} */
export function renderMarkdown(source) {
  const out = document.createDocumentFragment(), lines = source.replace(/\r\n?/g, '\n').split('\n');
  /** Open lists, outermost first. @type {{indent: number, list: HTMLElement, item: HTMLElement}[]} */
  const open = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue; // blank lines neither end a list nor add space
    const indent = indentOf(line), fence = /^\s*(`{3,}|~{3,})\s*([\w+#.-]{0,30})[^`]*$/.exec(line), rule = /^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line);
    const item = fence || rule ? null : ITEM.exec(line);
    if (item) {
      while (open.length && indent < open[open.length - 1].indent) open.pop();
      const tag = item[2] ? 'ul' : 'ol', text = item[4], task = /^\[([ xX])\]\s+(.*)$/.exec(text);
      let level = open[open.length - 1];
      if (level && indent >= level.indent + 2 && open.length < MAX_DEPTH || !level) {
        const list = tag === 'ol' ? el('ol', {start: Number(item[3])}) : el('ul');
        (level?.item ?? out).appendChild(list);
        open.push(level = {indent, list, item: list});
      } else if (level.list.localName !== tag) {
        const list = tag === 'ol' ? el('ol', {start: Number(item[3])}) : el('ul');
        level.list.after(list);
        level.list = list;
      }
      level.item = el('li', task ? {class: 'task'} : null);
      if (task) level.item.append(el('input', {type: 'checkbox', checked: task[1] !== ' ', disabled: true, 'aria-label': t(task[1] === ' ' ? 'taskOpen' : 'taskDone')}), ' ');
      inline(task ? task[2] : text, level.item);
      level.list.append(level.item);
      continue;
    }
    // An indented block belongs to the list item above it; anything else ends the list.
    while (open.length && indent < open[open.length - 1].indent + 2) open.pop();
    const into = open[open.length - 1]?.item ?? out;
    if (fence) {
      const code = [], end = new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`);
      while (++i < lines.length && !end.test(lines[i])) code.push(lines[i].slice(Math.min(indent, /^\s*/.exec(lines[i])?.[0].length ?? 0)));
      into.appendChild(codeBlock(code.join('\n'), fence[2]));
    } else if (rule) into.appendChild(el('hr'));
    else if (/^\s*(\$\$|\\\[)/.test(line)) {
      const close = line.trim().startsWith('$$') ? '$$' : '\\]';
      let text = line.trim().slice(2), j = i;
      while (!text.includes(close) && ++j < lines.length) text += '\n' + lines[j];
      const at = text.indexOf(close);
      if (at < 0 || text.slice(at + 2).trim()) into.appendChild(block('p', line)); // not a formula of its own
      else { into.appendChild(math(text.slice(0, at).trim(), true)); i = j; }
    } else if (tableAt(lines, i)) {
      let end = i + 2;
      while (end < lines.length && lines[end].includes('|')) end++;
      into.appendChild(table(lines.slice(i, end)));
      i = end - 1;
    } else {
      const heading = /^\s*(#{1,6})\s+(.+?)\s*#*$/.exec(line), quote = /^\s*>\s?(.*)$/.exec(line);
      if (heading) into.appendChild(block(heading[1].length < 3 ? 'h3' : 'h4', heading[2]));
      else if (quote) {
        const last = into.lastChild;
        if (last instanceof HTMLElement && last.localName === 'blockquote' && /^\s*>/.test(lines[i - 1] ?? '')) { last.append(el('br')); inline(quote[1], last); } else into.appendChild(block('blockquote', quote[1]));
      } else into.appendChild(block('p', line.trim()));
    }
  }
  return out;
}

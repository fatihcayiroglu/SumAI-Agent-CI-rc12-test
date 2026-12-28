// @ts-check
// Optional internet sources for the answers on screen. Nothing is requested before the user has
// seen and allowed every site.
import {el, ask} from './dom.js';
import {t, currentLang} from './i18n.js';
import {api, explain} from './api.js';
import {state, modelLabel, provider, selected} from './state.js';
import {usd} from './format.js';
import {claimRow, pickAndRun, outsiders, statusTag, listOf, showMetrics} from './verify.js';
import {renderMarkdown} from './markdown.js';

const tag = (/** @type {string} */ text, tone = '') => el('span', {class: 'tag ' + tone}, text);
/** Only https links from the server's own check become links. @param {string} url @param {string} text */
const link = (url, text) => el('a', {href: url, target: '_blank', rel: 'noopener noreferrer'}, text);
/** @param {any} s */
const sourceRow = s => el('li', {class: 'source'}, el('div', null, el('strong', null, s.id + ' '), link(s.url, s.title || s.host), el('span', {class: 'hint'}, ' ' + s.host + (s.publishedOn ? ' · ' + s.publishedOn : ''))),
  el('div', {class: 'tags'}, tag(t('kind.' + s.kind), s.kind === 'primary' ? 'good' : ''), tag(t('reliability.' + s.reliability), s.reliability === 'high' ? 'good' : s.reliability === 'low' ? 'warn' : ''), tag(t('recency.' + s.recency), s.recency === 'old' ? 'warn' : ''), tag(t('relevance.' + s.relevance), s.relevance === 'low' ? 'warn' : '')),
  s.warnings.includes('instructions_to_model') && el('div', {class: 'notice bad'}, t('sourceInjected', {n: s.removedInstructions.parts})));
/** @param {any[]} citations per answer @param {any[]} opened @returns {HTMLElement | null} */
function linkList(citations, opened) {
  const links = new Map(citations.flatMap(c => c.links).map((/** @type {any} */ l) => [l.url, l])), missing = new Set(citations.flatMap(c => c.missingReferences));
  const rows = [...[...links.values()].map((/** @type {any} */ l) => {
    const o = opened.find(x => x.url === l.url || x.url === l.url + '/'), status = o?.status ?? l.status;
    return el('li', null, tag(t('link.' + status), ['invalid', 'not_found', 'no_such_site'].includes(status) ? 'bad' : status === 'read' ? 'good' : ''), ' ', l.url);
  }), ...[...missing].map(n => el('li', null, tag(t('citationMissing', {n}), 'warn')))];
  return rows.length ? el('div', null, el('h3', null, t('linksTitle')), listOf(rows)) : null;
}
/** @param {{question: string, answers: any[], citations: any[]}} request */
export function sourcesBox({question, answers, citations}) {
  const result = el('div', {class: 'stack'}), note = el('div', {class: 'hint', role: 'status'}), known = linkList(citations, []);
  const blocked = !state.me.research ? 'sourcesOff' : state.prefs.localOnly ? 'sourcesLocal' : null;
  if (blocked) return el('div', null, known, el('h3', null, t('sourcesTitle')), el('div', {class: 'hint'}, t(blocked)));
  const query = el('input', {type: 'text', maxlength: 300, value: question.replace(/\s+/g, ' ').trim().slice(0, 300)}), engines = ['wikipedia', 'crossref'].map((name, i) => ({name, box: el('input', {type: 'checkbox', checked: i === 0})}));
  const cited = [...new Set(citations.flatMap(c => c.links.filter((/** @type {any} */ l) => l.status === 'unchecked').map((/** @type {any} */ l) => l.url)))].slice(0, 8);
  const urls = el('textarea', {spellcheck: false, placeholder: 'https://'}, cited.join('\n'));
  const run = el('button', {class: 'btn', type: 'button', onclick: async () => {
    run.disabled = true;
    note.textContent = '';
    try {
      const chosen = engines.filter(e => e.box.checked).map(e => e.name), list = urls.value.split(/\s+/).filter(Boolean);
      const body = {...(list.length ? {urls: list} : {}), ...(chosen.length ? {search: {query: query.value, engines: chosen, lang: currentLang()}} : {}), localOnly: state.prefs.localOnly}, plan = await api('POST', '/api/sources/plan', body);
      const ok = await ask({title: t('sourcesTitle'), body: [el('p', null, t('sourcesConfirm', {hosts: plan.hosts.join(', ')})), plan.query && el('p', null, t('sourcesQuerySent', {query: plan.query}))], actions: [{label: t('cancel'), value: ''}, {label: t('sourcesAllow'), value: 'yes', kind: 'primary'}]});
      if (ok !== 'yes') return;
      note.textContent = t('verifyBusy');
      const found = await api('POST', '/api/sources', {...body, planId: plan.planId});
      const checked = await api('POST', '/api/sources/check', {question, answers, sources: found.sources});
      note.textContent = '';
      known?.remove();
      show(found, checked);
    } catch (e) { note.textContent = explain(e, p => provider(p).label); } finally { run.disabled = false; }
  }}, t('sourcesRun'));
  /** @param {any} found @param {any} checked */
  function show(found, checked) {
    const rows = checked.claims.filter((/** @type {any} */ c) => c.evidence.length).map((/** @type {any} */ c) => {
      const row = claimRow(c);
      for (const e of c.evidence) row.append(el('div', {class: 'opinion hint'}, `${e.source}: “${e.quote}”`));
      return row;
    });
    const problems = found.searches.filter((/** @type {any} */ s) => s.status !== 'found').map((/** @type {any} */ s) => el('div', {class: 'hint'}, t(s.status === 'failed' ? 'searchFailed' : 'searchEmpty', {engine: t('engine.' + s.engine)})));
    /** @type {import('./state.js').Model[]} */
    const options = [...new Map([...selected(), ...outsiders(new Set())].filter(m => provider(m.provider).key !== 'missing' && !(state.prefs.localOnly && !provider(m.provider).local)).map(m => [m.provider + ':' + m.model, m])).values()], grounded = el('div', {class: 'stack'});
    result.replaceChildren(...[...problems, linkList(checked.citations, found.links),
      ...(found.sources.length ? [listOf(checked.sources.map(sourceRow)), el('div', {class: 'verdicts'}, ...Object.entries(checked.totals).map(([s, n]) => el('span', null, statusTag(s), ' ' + n))), el('div', {class: 'hint'}, t('sourcesMeaning')), rows.length && listOf(rows),
        el('h3', null, t('groundedTitle')), el('div', {class: 'hint'}, t('groundedHint')),
        options.length > 0 && pickAndRun({options, label: t('groundedRun'), url: '/api/sources/answer', body: m => ({question: question.slice(0, 8000) || '-', sources: found.sources, model: m, lang: currentLang()}), confirm: (plan, m) => t('groundedConfirm', {n: found.sources.length, model: modelLabel(m), cost: usd(plan.estimatedUsd)}), done: (out, m) => {
          grounded.replaceChildren(...[out.text ? el('div', {class: 'bubble'}, renderMarkdown(out.text)) : t('sourceNoAnswer', {why: out.error ?? out.status}), out.grounding && listOf(out.grounding.statements.map((/** @type {any} */ s) => el('li', null, tag(t('grounded.' + s.status), s.status === 'supported' ? 'good' : ['contradicted', 'invalid_citation'].includes(s.status) ? 'bad' : 'warn'), ' ', s.text))), showMetrics(out, m)].filter(Boolean));
        }}), grounded] : [t('sourcesNone')])].filter(x => x instanceof Node || typeof x === 'string'));
  }
  return el('div', null, known, el('details', {class: 'inner'}, el('summary', null, t('sourcesTitle')), el('div', {class: 'hint'}, t('sourcesHint')),
    el('div', {class: 'checks'}, ...engines.map(e => el('label', {class: 'check'}, e.box, el('span', null, t('engine.' + e.name))))), el('label', {class: 'field'}, el('span', null, t('sourcesQuery')), query),
    el('label', {class: 'field'}, el('span', null, t('sourcesUrls')), urls), el('div', {class: 'actions'}, run), note, result));
}

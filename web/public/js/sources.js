// @ts-check
// Optional internet sources for the answers on screen. Nothing is requested before the user has
// seen and allowed every site.
import {el, ask} from './dom.js';
import {t, currentLang} from './i18n.js';
import {api, explain} from './api.js';
import {state, modelLabel, provider, selected, usableModels} from './state.js';
import {researchTask, callsView} from './tasks.js';
import {usd} from './format.js';
import {claimRow, pickAndRun, outsiders, statusTag, listOf, showMetrics, askConsent} from './verify.js';
import {renderMarkdown} from './markdown.js';

const tag = (/** @type {string} */ text, tone = '') => el('span', {class: 'tag ' + tone}, text);
/** Only https links from the server's own check become links. @param {string} url @param {string} text */
const link = (url, text) => el('a', {href: url, target: '_blank', rel: 'noopener noreferrer'}, text);
/** @param {any} s */
const sourceRow = s => el('li', {class: 'source'}, el('div', null, el('strong', null, s.id + ' '), link(s.url, s.title || s.host), el('span', {class: 'hint'}, [' ' + s.host, s.publishedOn, s.modifiedOn && s.modifiedOn !== s.publishedOn && t('sourceChanged', {d: s.modifiedOn}), s.author && t('sourceBy', {name: s.author}), s.organisation && t('sourceOrg', {name: s.organisation})].filter(Boolean).join(' · '))),
  el('div', {class: 'tags'}, el('span', {class: 'tag ' + (s.role === 'primary' ? 'good' : s.role === 'opinion' ? 'warn' : ''), title: s.roleReasons.map((/** @type {string} */ r) => t('why.' + r)).join(', ')}, t('role.' + s.role)), tag(t('reliability.' + s.reliability), s.reliability === 'high' ? 'good' : s.reliability === 'low' ? 'warn' : ''), tag(t('recency.' + s.recency), s.recency === 'old' ? 'warn' : ''), tag(t('relevance.' + s.relevance), s.relevance === 'low' ? 'warn' : '')),
  s.roleReasons.length > 0 && el('div', {class: 'hint'}, s.roleReasons.map((/** @type {string} */ r) => t('why.' + r)).join(', ')), s.warnings.includes('dates_disagree') && el('div', {class: 'hint'}, t('sourceDates')),
  s.warnings.includes('instructions_to_model') && el('div', {class: 'notice bad'}, t('sourceInjected', {n: s.removedInstructions.parts})));
/** One passage with where it stands. @param {any} e */
const passage = e => el('div', {class: 'opinion hint', dataset: {stance: e.stance}}, `${e.source}: “${e.quote}” — ${t('stance.' + e.stance)}${e.kind ? ` (${t('differs.' + e.kind)})` : ''}`, e.context !== e.quote && el('details', null, el('summary', null, t('evidenceContext')), e.context));
/** What a claim rests on, without a verdict on its truth. @param {any} b */
const basisLine = b => el('div', {class: 'hint', dataset: {basis: b.level}}, [t('basis.' + b.level, {n: b.independentOrigins}), ...b.notes.map((/** @type {string} */ n) => t('basisNote.' + n))].join(' · '));
const CITE = {supported: 'good', invented: 'bad', contradicted: 'bad', missing: 'bad', unsupported: 'warn', unsure: 'warn'}, QUOTED = {exact: 'good', out_of_context: 'bad', altered: 'bad', not_found: 'warn'};
/** @param {any[]} citations */
const quoteList = citations => { const all = citations.flatMap(c => c.quotes ?? []); return all.length ? el('div', null, el('h3', null, t('quotesTitle')), listOf(all.map(q => el('li', null, tag(t('quote.' + q.status), QUOTED[/** @type {'exact'} */ (q.status)]), ` “${q.quote}”`, q.source && el('span', {class: 'hint'}, ' — ' + q.source), q.namedSource && el('div', {class: 'hint'}, t('quoteOther', {s: q.source})), q.context && q.status !== 'exact' && el('div', {class: 'hint opinion'}, q.context))))) : null; };
/** @param {any[]} citations per answer @param {any[]} opened @returns {HTMLElement | null} */
function linkList(citations, opened) {
  const links = new Map(citations.flatMap(c => c.links).map((/** @type {any} */ l) => [l.url, l])), missing = new Set(citations.flatMap(c => c.missingReferences));
  const classes = new Map(citations.flatMap(c => c.checked ?? []).filter(c => c.class !== 'unchecked').map((/** @type {any} */ c) => [c.url, c]));
  const rows = [...[...links.values()].map((/** @type {any} */ l) => {
    const c = classes.get(l.url);
    if (c) return el('li', {dataset: {cite: c.class}}, tag(t('cite.' + c.class), CITE[/** @type {'supported'} */ (c.class)] ?? ''), ' ', l.url, ...c.statements.map((/** @type {any} */ s) => el('div', {class: 'hint opinion'}, `${t('cite.' + s.status)}: ${s.text}${s.quote ? ` ↔ “${s.quote}”` : ''}`)));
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
      const checked = await api('POST', '/api/sources/check', {question, answers, sources: found.sources, links: found.links});
      note.textContent = '';
      known?.remove();
      show(found, checked);
    } catch (e) { note.textContent = explain(e, p => provider(p).label); } finally { run.disabled = false; }
  }}, t('sourcesRun'));
  /** @param {any} found @param {any} checked */
  function show(found, checked) {
    const rows = checked.claims.filter((/** @type {any} */ c) => c.evidence.length).map((/** @type {any} */ c) => {
      const row = claimRow(c);
      row.append(basisLine(c.basis), ...c.evidence.map(passage));
      return row;
    });
    const problems = found.searches.filter((/** @type {any} */ s) => s.status !== 'found').map((/** @type {any} */ s) => el('div', {class: 'hint'}, t(s.status === 'failed' ? 'searchFailed' : 'searchEmpty', {engine: t('engine.' + s.engine)})));
    /** @type {import('./state.js').Model[]} */
    const options = [...new Map([...selected(), ...outsiders(new Set())].filter(m => provider(m.provider).key !== 'missing' && !(state.prefs.localOnly && !provider(m.provider).local)).map(m => [m.provider + ':' + m.model, m])).values()], grounded = el('div', {class: 'stack'});
    result.replaceChildren(...[...problems, linkList(checked.citations, found.links),
      ...(found.sources.length ? [listOf(checked.sources.map(sourceRow)), el('div', {class: 'verdicts'}, ...Object.entries(checked.totals).map(([s, n]) => el('span', null, statusTag(s), ' ' + n))), el('div', {class: 'hint'}, t('sourcesMeaning')), rows.length && listOf(rows), quoteList(checked.citations), checked.origins.links.length > 0 && el('div', null, el('h3', null, t('originsTitle')), el('div', {class: 'hint'}, t('originsHint')), listOf(checked.origins.links.map((/** @type {any} */ l) => el('li', null, `${l.a} + ${l.b}: ${t('origin.' + l.reason)}`)))),
        ...meaningPart(checked, found, options),
        el('h3', null, t('groundedTitle')), el('div', {class: 'hint'}, t('groundedHint')),
        options.length > 0 && pickAndRun({options, label: t('groundedRun'), url: '/api/sources/answer', body: m => ({question: question.slice(0, 8000) || '-', sources: found.sources, model: m, lang: currentLang()}), confirm: (plan, m) => t('groundedConfirm', {n: found.sources.length, model: modelLabel(m), cost: usd(plan.estimatedUsd)}), done: (out, m) => {
          grounded.replaceChildren(...[out.text ? el('div', {class: 'bubble'}, renderMarkdown(out.text)) : t('sourceNoAnswer', {why: out.error ?? out.status}), out.grounding && listOf(out.grounding.statements.map((/** @type {any} */ s) => el('li', null, tag(t('grounded.' + s.status), s.status === 'supported' ? 'good' : ['contradicted', 'invalid_citation'].includes(s.status) ? 'bad' : 'warn'), ' ', s.text))), showMetrics(out, m)].filter(Boolean));
        }}), grounded] : [t('sourcesNone')])].filter(x => x instanceof Node || typeof x === 'string'));
  }
  /** @param {any} checked @param {any} found @param {import('./state.js').Model[]} options */
  function meaningPart(checked, found, options) {
    // What is still open or in dispute comes first; sums that were recomputed need no reader.
    const claims = [...new Set([...checked.claims].filter(c => !['verified', 'refuted'].includes(c.status)).sort((a, b) => Number(a.status === 'sourced') - Number(b.status === 'sourced')).map(c => c.text))].slice(0, 12), out = el('div', {class: 'stack'});
    if (!claims.length || !options.length) return [];
    return [el('h3', null, t('meaningTitle')), el('div', {class: 'hint'}, t('meaningHint')), pickAndRun({options, label: t('meaningRun'), url: '/api/sources/meaning', body: m => ({claims, sources: found.sources, model: m, lang: currentLang()}), confirm: (plan, m) => t('meaningConfirm', {n: claims.length, model: modelLabel(m), cost: usd(plan.estimatedUsd)}), done: (r, m) => {
      const read = (r.reading?.claims ?? []).filter((/** @type {any} */ c) => c.readings.length), dropped = (r.reading?.claims ?? []).reduce((/** @type {number} */ n, /** @type {any} */ c) => n + c.dropped, 0);
      out.replaceChildren(...[read.length ? listOf(read.map((/** @type {any} */ c) => el('li', null, c.text, ...c.readings.map((/** @type {any} */ x) => el('div', {class: 'opinion hint', dataset: {relation: x.relation}}, tag(t('relation.' + x.relation), x.relation === 'contradicts' ? 'warn' : ''), ` ${x.source}: “${x.quote}” — ${x.reason}`, ...x.warnings.map((/** @type {string} */ w) => el('div', {class: 'problem'}, t('readWarn.' + w)))))))) : t('meaningNone'), dropped > 0 && el('div', {class: 'hint'}, t('meaningDropped', {n: dropped})), showMetrics(r, m)].filter(x => typeof x === 'string' || x instanceof Node));
    }}), out];
  }
  /** Lets a model look for pages; the person then gets and checks them. */
  function researchPart() {
    const usable = usableModels();
    if (!usable.length) return null;
    const pick = el('select', {'aria-label': t('researchRun')}, ...usable.map((m, i) => el('option', {value: String(i)}, modelLabel(m)))), said = el('div', {class: 'stack'});
    const go = el('button', {class: 'btn', type: 'button', id: 'researchRun', onclick: async () => {
      go.disabled = true;
      try {
        const out = await researchTask(question, answers.flatMap(a => a.text.split('\n').filter((/** @type {string} */ l) => l.trim().length > 20)), usable[Number(pick.value)], {consentFor: askConsent}, text => { note.textContent = text; });
        note.textContent = '';
        if (!out) return;
        urls.value = [...new Set([...urls.value.split(/\s+/).filter(Boolean), ...out.pages])].slice(0, 8).join('\n');
        said.replaceChildren(...[el('div', {class: 'notice', role: 'status'}, t('researchDone', {n: out.pages.length})), callsView(out.run), out.run.answer && el('details', {class: 'fold'}, el('summary', null, t('researchSaid')), el('div', {class: 'fold-body'}, renderMarkdown(out.run.answer)))].filter(x => x instanceof Node));
      } catch (e) { note.textContent = explain(e, p => provider(p).label); } finally { go.disabled = false; }
    }}, t('researchRun'));
    return el('div', null, el('div', {class: 'hint'}, t('researchHint')), el('div', {class: 'judge-row'}, pick, go), said);
  }
  return el('div', null, known, el('details', {class: 'inner'}, el('summary', null, t('sourcesTitle')), el('div', {class: 'hint'}, t('sourcesHint')),
    el('div', {class: 'checks'}, ...engines.map(e => el('label', {class: 'check'}, e.box, el('span', null, t('engine.' + e.name))))), el('label', {class: 'field'}, el('span', null, t('sourcesQuery')), query),
    el('label', {class: 'field'}, el('span', null, t('sourcesUrls')), urls), researchPart(), el('div', {class: 'actions'}, run), note, result));
}

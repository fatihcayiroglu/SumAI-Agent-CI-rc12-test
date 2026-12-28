// @ts-check
import {t, tCode, currentLang} from './i18n.js';
const locale = () => currentLang() === 'tr' ? 'tr-TR' : 'en-US';
/** @param {number | null | undefined} v */
export function usd(v) {
  if (v === null || v === undefined) return t('unknown');
  if (v === 0) return '$0';
  if (v < 1e-6) return '<$' + (1e-6).toLocaleString(locale(), {maximumFractionDigits: 6}); // never rounded to nothing
  return '$' + v.toLocaleString(locale(), {minimumFractionDigits: 2, maximumFractionDigits: v < .01 ? 6 : 4});
}
export const number = (/** @type {number | null | undefined} */ v) => v === null || v === undefined ? t('unknown') : v.toLocaleString(locale());
export const seconds = (/** @type {number} */ ms) => ms < 10 ? '<' + (.01).toLocaleString(locale()) : (ms / 1000).toLocaleString(locale(), {maximumFractionDigits: ms < 10_000 ? 2 : 1});
/** A saved time in the language of the page; chats saved by older versions hold finished text. @param {string} saved */
export const when = saved => /^\d{4}-\d\d-\d\dT/.test(saved) ? new Date(saved).toLocaleString(locale(), {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) : saved;
/** Interval ends rounded outwards, so rounding never makes evidence look stronger. @param {{lower: number, upper: number}} i */
export const interval = i => ({lo: Math.floor(i.lower * 100), hi: Math.ceil(i.upper * 100)});
/** Why a contacted model gave nothing. @param {any} r */
export function failure(r) {
  const code = ['timeout', 'cancelled'].includes(r.error) ? r.error : r.errorCategory === 'transport_or_response_error' && r.local ? 'transport_local' : r.errorCategory;
  return tCode('res', code, {code: r.error ?? '?'}) + (r.retryAfterSeconds ? ' ' + t('retryAfter', {n: r.retryAfterSeconds}) : '');
}
export const skipReason = (/** @type {any} */ r) => tCode('skip', r.reason);
/** Why an independent review gave no verdict. @param {string | null} code */
export function reviewProblem(code) {
  if (['invalid_verdict_schema', 'incomplete_or_invalid_json'].includes(code ?? '')) return t('judgeInvalid');
  if (code === 'api_key_rejected') return t('res.authentication_or_permission');
  if (code === 'output_limit_before_text') return t('res.output_limit_reached');
  const status = Number(/^http_(\d{3})$/.exec(code ?? '')?.[1]);
  const category = status === 429 ? 'rate_limit_or_quota' : status === 402 ? 'insufficient_balance' : [401, 403].includes(status) ? 'authentication_or_permission' : status >= 500 ? 'provider_server_error' : status ? 'request_rejected' : code === 'credential_echo' ? 'security_rejection' : code === 'request_failed' ? 'transport_or_response_error' : code;
  return tCode('res', category);
}

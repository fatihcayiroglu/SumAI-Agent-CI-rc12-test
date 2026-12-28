// @ts-check
import {t, has} from './i18n.js';

export class ApiError extends Error {
  /** @param {string} code @param {number} status @param {Record<string, any>} [details] */
  constructor(code, status, details = {}) { super(code); this.code = code; this.status = status; this.details = details; }
}
let token = '', expired = () => {};
/** Called when the server no longer accepts the token of a signed-in page. @param {() => void} f */
export const onExpired = f => { expired = f; };
export const useToken = (/** @type {string} */ value) => { token = value; };

/** @param {string} method @param {string} path @param {any} [body] @param {{signal?: AbortSignal}} [options] @returns {Promise<any>} */
export async function api(method, path, body, {signal} = {}) {
  const form = body instanceof FormData;
  let response;
  try {
    response = await fetch(path, {method, credentials: 'omit', cache: 'no-store', signal, headers: {...(token ? {Authorization: 'Bearer ' + token} : {}), ...(body !== undefined && !form ? {'Content-Type': 'application/json'} : {})},
      ...(body === undefined ? {} : {body: form ? body : JSON.stringify(body)})});
  } catch (error) {
    if (signal?.aborted) throw new ApiError('cancelled', 0);
    throw error instanceof ApiError ? error : new ApiError('network', 0);
  }
  let data = null;
  try { data = await response.json(); } catch { if (signal?.aborted) throw new ApiError('cancelled', 0); }
  if (response.status === 401 && token) expired();
  if (!response.ok) throw new ApiError(typeof data?.error === 'string' ? data.error : 'http_' + response.status, response.status, data?.details);
  if (data === null) throw new ApiError('network', 0);
  return data;
}
/** Like api(), for work that reports its progress line by line before the result.
 * @param {string} path @param {any} body @param {(event: any) => void} onEvent @param {{signal?: AbortSignal}} [options] @returns {Promise<any>} */
export async function stream(path, body, onEvent, {signal} = {}) {
  try {
    const response = await fetch(path, {method: 'POST', credentials: 'omit', cache: 'no-store', signal, headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    if (response.status === 401 && token) expired();
    if (!response.headers.get('Content-Type')?.includes('ndjson')) {
      const data = await response.json();
      if (!response.ok) throw new ApiError(typeof data?.error === 'string' ? data.error : 'http_' + response.status, response.status, data?.details);
      return data;
    }
    const reader = /** @type {ReadableStream<Uint8Array>} */ (response.body).getReader(), decoder = new TextDecoder();
    for (let rest = ''; ;) {
      const {done, value} = await reader.read();
      rest += decoder.decode(value, {stream: !done});
      const lines = rest.split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        const data = JSON.parse(line);
        if (data.error) throw new ApiError(data.error, 0);
        if (data.done) return data.done;
        onEvent(data.event);
      }
      if (done) throw new ApiError('network', 0);
    }
  } catch (error) {
    if (signal?.aborted) throw new ApiError('cancelled', 0);
    throw error instanceof ApiError ? error : new ApiError('network', 0);
  }
}
/** @param {unknown} error @param {(provider: string) => string} [providerName] */
export function explain(error, providerName = p => p) {
  if (!(error instanceof ApiError)) { console.error(error); return t('errDefault', {code: 'client'}); }
  if (error.code === 'network') return t('connErr');
  if (error.code === 'cancelled') return t('stopped');
  // Engine codes such as missing_or_invalid_key_openai name the provider in the code.
  const key = /^missing_or_invalid_key_([a-z]+)$/.exec(error.code);
  const code = key ? 'missing_api_key' : /^missing_or_invalid_model_/.test(error.code) ? 'invalid_model' : error.code;
  const text = has('err.' + code) ? t('err.' + code, {provider: providerName(key?.[1] ?? error.details?.provider ?? '')}) : t('errDefault', {code});
  return error.details?.retryAfterSeconds ? `${text} ${t('retryAfter', {n: error.details.retryAfterSeconds})}` : text;
}

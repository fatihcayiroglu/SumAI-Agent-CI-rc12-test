// A FAKE web for source tests: real request options and streams, no network.
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
export const page = (text, title = 'Sayfa') => [200, {'content-type': 'text/html; charset=utf-8'}, `<title>${title}</title><p>${text}</p>`];
export function fakeWeb(pages) {
  const requests = [];
  return {requests, transport: {
    resolve: async () => [{address: '93.184.216.34', family: 4}],
    send(url, options, done) {
      requests.push({url: url.href, headers: options.headers});
      const request = new EventEmitter();
      request.end = () => {
        const [status, headers, body] = pages[url.href] ?? pages[url.hostname] ?? [404, {}, ''], response = Readable.from([Buffer.from(body)]);
        setImmediate(() => done(Object.assign(response, {statusCode: status, headers})));
      };
      return request;
    },
  }};
}
export const wiki = (...rows) => [200, {'content-type': 'application/json'}, JSON.stringify({query: {pages: rows.map((r, index) => ({index, title: r.title, extract: r.text, canonicalurl: r.url, revisions: [{timestamp: r.date ?? '2026-01-02T00:00:00Z'}]}))}})];

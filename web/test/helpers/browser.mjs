// Browser tests drive the real page and the real HTTP server; only the AI providers are fakes.
import * as engines from 'playwright';

/** chromium, firefox or webkit; the last two run in CI. */
export const engine = process.env.SUMAI_E2E_BROWSER || 'chromium';

export async function openBrowser() {
  const browser = await engines[engine].launch();
  return {browser, close: () => browser.close(), async page(base, {token, ...options} = {}) {
    if (engine === 'firefox') delete options.isMobile; // not known there
    const context = await browser.newContext({viewport: {width: 1280, height: 800}, locale: 'tr-TR', ...options}), page = await context.newPage();
    const problems = [];
    page.on('console', m => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); });
    page.on('pageerror', e => problems.push(String(e)));
    // The page must not need anything from outside its own server.
    const outside = [];
    await context.route(url => !String(url).startsWith(base) && !String(url).startsWith('data:'), route => { outside.push(route.request().url()); return route.abort(); });
    await page.goto(base + (token ? '/#token=' + token : ''));
    return {page, context, problems, outside};
  }};
}
/** Accepts the consent dialog and remembers it. */
export async function allowCloud(page) {
  await page.locator('#consentRemember').check();
  await page.locator('dialog [data-action=allow]').click();
}
export async function ask(page, text) {
  await page.locator('#userInput').fill(text);
  await page.locator('#sendBtn').click();
}

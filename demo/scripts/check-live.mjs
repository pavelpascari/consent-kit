// `npm run check:live`: a smoke check that a running demo starts clean and that its guided
// path works, in Chromium, as a visitor would see it.
//
//   npm run check:live                                   https://demo.consent-kit.com
//   npm run check:live -- http://localhost:8788          a local `npm run dev`
//   npm run check:live -- http://localhost:8788 --simulate-injection
//
// It checks that:
//  - the page's Cache-Control includes `no-transform`, which keeps Cloudflare from injecting
//    its Web Analytics snippet (static.cloudflareinsights.com) into the HTML;
//  - nothing is requested from cloudflareinsights;
//  - after load there is no problem line in the inspector and step 3 is not done;
//  - step 3 makes the deliberate mistake: tracker.example is reported and step 3 is done.
//
// With --simulate-injection (local dev only: the `dev` environment's Worker adds the snippet on
// `?simulate=injected-script`) it checks the opposite of the first two instead: the injected
// script is flagged in the inspector and in the note beside the result, and it neither
// completes step 3 nor changes the result.
//
// The browser sends the user agent of a regular, headed Chrome: some edges treat headless
// browsers differently, and the check is about what visitors get.
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const simulate = args.includes('--simulate-injection');
const base = new URL(args.find((arg) => !arg.startsWith('--')) ?? process.env.CHECK_URL ?? 'https://demo.consent-kit.com/');
const target = new URL(base);
if (simulate) target.searchParams.set('simulate', 'injected-script');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `\n      ${detail}` : ''}\n`);
}

const browser = await chromium.launch();
try {
  const userAgent = (await browser.newPage().then(async (page) => {
    const ua = await page.evaluate(() => navigator.userAgent);
    await page.close();
    return ua;
  })).replace('HeadlessChrome', 'Chrome');
  const context = await browser.newContext({ userAgent, viewport: { width: 720, height: 560 } });
  const page = await context.newPage();
  const insights = [];
  page.on('request', (request) => {
    if (request.url().includes('cloudflareinsights')) insights.push(request.url());
  });

  const response = await page.goto(target.href, { waitUntil: 'load' });
  const cacheControl = response?.headers()['cache-control'] ?? '';
  check('Cache-Control of / includes no-transform', /(^|[\s,])no-transform($|[\s,])/i.test(cacheControl), `Cache-Control: ${cacheControl || '(none)'}`);
  // Let the inspector poll and the policy report.
  await page.waitForTimeout(1500);

  const problems = () => page.locator('.line.tone-problem .subject').allTextContents();
  // Read straight from the DOM, so that a page without the guided path fails the checks instead of waiting.
  const step3 = () => page.evaluate(() => document.querySelector('[data-step="mistake"]')?.getAttribute('data-state') ?? '(no step 3)');
  const result = () => page.evaluate(() => (document.querySelector('#guide-result')?.textContent ?? '(no result line)').replace(/\s+/g, ' ').trim());
  const note = () =>
    page.evaluate(() => {
      const element = document.querySelector('#guide-environment');
      return element === null || element.hidden ? '' : (element.textContent ?? '');
    });

  if (simulate) {
    check('the simulated snippet was injected and requested', insights.length > 0, insights[0] ?? 'no request to cloudflareinsights');
    const flagged = await problems();
    check('the inspector flags it (red)', flagged.some((subject) => subject.includes('cloudflareinsights')), flagged.join(' | '));
    check('the note beside the result names it', (await note()).includes('static.cloudflareinsights.com'), await note());
    check('it does not complete step 3', (await step3()) !== 'done', `step 3: ${await step3()}`);
    check('the result is the first step’s, not the finding', /No decision yet/.test(await result()), await result());
  } else {
    check('nothing is requested from cloudflareinsights', insights.length === 0, insights.join(' '));
    const flagged = await problems();
    check('after load: no problem line in the inspector', flagged.length === 0, flagged.join(' | '));
    check('after load: step 3 is not done', (await step3()) !== 'done', `step 3: ${await step3()}`);
    check('after load: no environmental note', (await note()) === '', await note());
  }

  const clicked = await page.click('#step-mistake', { timeout: 5000 }).then(
    () => true,
    () => false,
  );
  check('step 3: its button is on the page', clicked);
  await page.waitForFunction(() => document.querySelector('[data-step="mistake"]')?.getAttribute('data-state') === 'done', null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(500);
  const after = await problems();
  check('step 3: tracker.example is reported in the inspector', after.some((subject) => subject.includes('tracker.example')), after.join(' | '));
  check('step 3: done', (await step3()) === 'done', `step 3: ${await step3()}`);
  check('step 3: the result names tracker.example', (await result()).includes('tracker.example'), await result());
  if (simulate) check('step 3: the note still names the injected script, not the mistake', !(await note()).includes('tracker.example') && (await note()).includes('cloudflareinsights'), await note());
} finally {
  await browser.close();
}

const failed = results.filter((entry) => !entry.ok).length;
process.stdout.write(`\n${failed === 0 ? 'check:live passed' : 'check:live FAILED'}: ${results.length - failed} of ${results.length} checks passed (${target.href}).\n`);
process.exit(failed === 0 ? 0 : 1);

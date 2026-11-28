// The site-wide beta notice. One source for both places it is shown:
//   - docs pages: Starlight's Banner slot (BetaBanner.astro, set in astro.config.mjs → starlight.components);
//   - the template's own pages (landing, playground, blog): src/middleware.ts inserts it above <main>.
// No script and no <style> element, so the CSP needs nothing new; the stylesheet is beta.css.
// Remove both wirings when consent-kit reaches 1.0.
export const BETA_NOTICE_HTML =
  '<div class="ck-beta" role="note"><p><strong>Beta.</strong> consent-kit is at 0.x: expect breaking changes ' +
  'between releases, and treat everything it generates as a draft. ' +
  '<a href="https://github.com/pavelpascari/consent-kit/issues">Report a problem or share feedback</a>.</p></div>';

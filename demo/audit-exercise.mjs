// Passed to `consent-kit audit` as `--exercise`: runs after every page load, in every
// consent state. The theme key is only written on a click, and opening a recipe is what
// Acme Stats counts, so the audit does both.
export default async function exercise(page) {
  await page.click('#theme-toggle');
  await page.click('[data-recipe="miso-soup"]');
}

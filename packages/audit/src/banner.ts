/**
 * Drives CookieConsent v3 through its real UI: every consent change the audit
 * makes is a pointer click on the element a visitor would click. The default
 * selectors are CookieConsent's own markup (vanilla-cookieconsent 3.x):
 *
 *   #cc-main .cm                        the consent modal (first layer)
 *   .cm [data-role="all|necessary|show"]  Accept all / Reject all / Manage preferences
 *   #cc-main .pm                        the preferences modal
 *   .pm__section-title-wrapper input.section__toggle[value="<category>"]
 *   .pm [data-role="save|necessary|all"]
 *   [data-cc="show-preferencesModal"]   the documented attribute for a "reopen" link
 */
import type { Locator } from 'playwright';
import type { Session } from './session.ts';
import type { Selectors } from './types.ts';

export const DEFAULT_SELECTORS: Selectors = {
  banner: '#cc-main .cm',
  accept: '#cc-main .cm [data-role="all"]',
  reject: '#cc-main .cm [data-role="necessary"]',
  managePreferences: '#cc-main .cm [data-role="show"]',
  preferencesModal: '#cc-main .pm',
  preferencesLink: 'footer [data-cc="show-preferencesModal"], [role="contentinfo"] [data-cc="show-preferencesModal"]',
  categoryToggle: '#cc-main .pm .pm__section-title-wrapper input.section__toggle[value="{category}"]',
  save: '#cc-main .pm [data-role="save"]',
  rejectInPreferences: '#cc-main .pm [data-role="necessary"]',
};

/** The audit could not operate the banner. The message says which element was missing. */
export class DriveError extends Error {}

/** The click went through, but the consent cookie does not reflect it. */
export class ConsentNotRecordedError extends Error {}

export interface Banner {
  selectors: Selectors;
  /** Ids of the consent categories, i.e. the toggles the preferences modal should have. */
  categories: readonly string[];
}

/** How long to wait for something that should already be on screen. */
function presenceTimeout(session: Session): number {
  return Math.min(2000, session.config.timeoutMs);
}

export async function isVisible(session: Session, selector: string, wait = true): Promise<boolean> {
  const locator = session.page.locator(selector).first();
  if (!wait) return locator.isVisible().catch(() => false);
  return locator
    .waitFor({ state: 'visible', timeout: presenceTimeout(session) })
    .then(() => true)
    .catch(() => false);
}

async function click(session: Session, selector: string, what: string): Promise<void> {
  try {
    await session.page.locator(selector).first().click();
  } catch (error) {
    throw new DriveError(`could not click ${what} (${selector}): ${(error as Error).message.split('\n')[0]}`);
  }
}

/** After a decision: the cookie must say `granted`, then the page gets time to react (it may reload). */
async function decided(session: Session, banner: Banner, granted: readonly string[], action: string): Promise<void> {
  const { ok, actual } = await session.waitForConsent(granted, banner.categories);
  await session.page.waitForLoadState('load').catch(() => undefined);
  await session.settle();
  await session.snapshot();
  if (!ok) {
    throw new ConsentNotRecordedError(
      `${action}, but the consent cookie "${session.config.consentCookieName}" ` +
        (actual === null ? 'was not written' : `holds categories [${actual.join(', ')}]`) +
        `; expected exactly [${granted.join(', ')}] of the consent categories [${banner.categories.join(', ')}].`,
    );
  }
}

/** Clicks Accept on the first layer. */
export async function acceptAll(session: Session, banner: Banner, phase: string): Promise<void> {
  if (!(await isVisible(session, banner.selectors.accept))) {
    throw new DriveError(`no visible Accept button on the first layer (${banner.selectors.accept})`);
  }
  session.setPhase(phase, banner.categories);
  await click(session, banner.selectors.accept, 'Accept');
  await decided(session, banner, banner.categories, 'clicked Accept');
}

/** Opens the preferences modal: from the banner while it is showing, otherwise from the page's own link. */
export async function openPreferences(session: Session, banner: Banner): Promise<void> {
  const { selectors } = banner;
  if (await isVisible(session, selectors.preferencesModal, false)) return;
  if (await isVisible(session, selectors.managePreferences, false)) {
    await click(session, selectors.managePreferences, 'the banner\'s "manage preferences" button');
  } else if (await isVisible(session, selectors.preferencesLink)) {
    await click(session, selectors.preferencesLink, 'the preferences link');
  } else {
    throw new DriveError(
      `no way to open the preferences: neither the banner's button (${selectors.managePreferences}) ` +
        `nor a preferences link (${selectors.preferencesLink}) is visible`,
    );
  }
  if (!(await isVisible(session, selectors.preferencesModal))) {
    throw new DriveError(`the preferences modal (${selectors.preferencesModal}) did not open`);
  }
}

async function setToggle(toggle: Locator, on: boolean): Promise<void> {
  if ((await toggle.isChecked()) === on) return;
  // CookieConsent hides the checkbox and shows a styled label: click what the visitor clicks.
  const label = toggle.locator('xpath=ancestor::label[1]');
  if ((await label.count()) > 0) await label.click();
  else await toggle.click({ force: true });
  if ((await toggle.isChecked()) !== on) await toggle.setChecked(on, { force: true });
}

/** Opens the preferences, sets every consent category's toggle to match `granted`, and saves. */
export async function saveCategories(session: Session, banner: Banner, granted: readonly string[], phase: string): Promise<void> {
  await openPreferences(session, banner);
  for (const category of banner.categories) {
    const selector = banner.selectors.categoryToggle.replace('{category}', category);
    const toggle = session.page.locator(selector).first();
    if ((await toggle.count()) === 0) {
      throw new DriveError(`the preferences modal has no toggle for the category "${category}" (${selector})`);
    }
    try {
      await setToggle(toggle, granted.includes(category));
    } catch (error) {
      throw new DriveError(`could not switch the "${category}" toggle (${selector}): ${(error as Error).message.split('\n')[0]}`);
    }
  }
  session.setPhase(phase, granted);
  await click(session, banner.selectors.save, 'the "save" button of the preferences modal');
  await decided(session, banner, granted, `saved the preferences with [${granted.join(', ')}] switched on`);
}

/**
 * Rejects everything: the first layer's Reject button when there is one,
 * otherwise through the preferences modal (check 7 reports the missing button).
 */
export async function rejectAll(session: Session, banner: Banner, phase: string): Promise<'first-layer' | 'preferences'> {
  const { selectors } = banner;
  if (await isVisible(session, selectors.reject)) {
    session.setPhase(phase, []);
    await click(session, selectors.reject, 'Reject');
    await decided(session, banner, [], 'clicked Reject');
    return 'first-layer';
  }
  await openPreferences(session, banner);
  if (await isVisible(session, selectors.rejectInPreferences, false)) {
    session.setPhase(phase, []);
    await click(session, selectors.rejectInPreferences, 'the "reject" button of the preferences modal');
    await decided(session, banner, [], 'clicked Reject in the preferences modal');
  } else {
    await saveCategories(session, banner, [], phase);
  }
  return 'preferences';
}

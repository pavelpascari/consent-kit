import type { PresetCatalogue } from '@consent-kit/schema';
import { acmeAnalytics } from './acme-analytics.ts';
import { plausible } from './plausible.ts';

/**
 * Every version of every built-in preset. Old versions stay in the list: a
 * project pinned to an exact version keeps resolving, and the version-history
 * test compares each version with the one before it.
 */
export const catalogue: PresetCatalogue = [acmeAnalytics, plausible];

export { acmeAnalytics, plausible };

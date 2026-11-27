import type { ESLint, Linter } from 'eslint';
import { noRawStorage } from './no-raw-storage.ts';

export { RAW_APIS, type NoRawStorageOptions, type RawApi } from './no-raw-storage.ts';
export { RULE_ID, findDisableComments, type DisableComment } from './disable-comments.ts';

export const rules: NonNullable<ESLint.Plugin['rules']> = { 'no-raw-storage': noRawStorage };

const plugin: ESLint.Plugin & { configs: { recommended: Linter.Config } } = {
  meta: { name: 'eslint-plugin-consent-kit', version: '0.0.0' },
  rules,
  configs: { recommended: {} },
};

/**
 * Flat config enabling the plugin under the `consent-kit` namespace:
 *
 *     import consentKit from 'eslint-plugin-consent-kit';
 *     export default [consentKit.configs.recommended];
 */
export const recommended: Linter.Config = {
  name: 'consent-kit/recommended',
  plugins: { 'consent-kit': plugin },
  rules: { 'consent-kit/no-raw-storage': 'error' },
};
plugin.configs.recommended = recommended;

export default plugin;

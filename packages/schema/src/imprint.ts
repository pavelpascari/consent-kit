import type { RegisterType } from './types.ts';

/** The registers `imprint.register.type` can name (§ 5 (1) no. 4 DDG). */
export const REGISTER_TYPES = ['commercial', 'association', 'partnership', 'cooperative'] as const satisfies readonly RegisterType[];

/**
 * A VAT identification number as the EU issues them: the two-letter prefix of the member state
 * (`EL` for Greece, `XI` for Northern Ireland), then 2 to 13 letters, digits, `+` or `*`.
 * Spaces are not part of the number.
 */
export const VAT_ID_PATTERN = /^[A-Z]{2}[0-9A-Z+*]{2,13}$/;

/** A telephone number as printed: digits, spaces, "+", "-", "/", "." and parentheses, with at least 6 digits. */
export const PHONE_PATTERN = /^\+?[0-9 ()./-]+$/;
export const MIN_PHONE_DIGITS = 6;

/** The browser-side API: everything a generated `storage.gen.ts` imports. No registry or codegen code. */
export type * from './types.ts';
export { createStorage } from './storage.ts';
export { cookieConsentAccepted } from './cookie-consent.ts';
export { syncEmbeds } from './embeds.ts';
export {
  consentReceipt,
  installConsentReceipts,
  sendConsentReceipt,
  type ConsentReceipt,
  type ReceiptEnvironment,
  type ReceiptPurpose,
  type ReceiptSettings,
  type ReceiptsHandle,
  type ReceiptTransport,
} from './receipts.ts';

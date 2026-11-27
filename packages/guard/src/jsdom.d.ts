// Minimal typing for the test-only use of jsdom (no @types/jsdom in the workspace).
declare module 'jsdom' {
  export class JSDOM {
    constructor(html?: string, options?: Record<string, unknown>);
    readonly window: Window & typeof globalThis;
  }
}

// Where the live demo app is served. Set PUBLIC_DEMO_ORIGIN to override (an origin, no path).
// `astro dev` frames the demo's local server; a build frames the production demo, which is the
// origin privacy.registry.yaml declares (artefact `demo-embed`), so the generated CSP admits it.
const DEV_DEMO_ORIGIN = 'http://localhost:8788';
const PRODUCTION_DEMO_ORIGIN = 'https://demo.consent-kit.com';

const configured: string | undefined = import.meta.env.PUBLIC_DEMO_ORIGIN;

export const DEMO_ORIGIN = new URL(configured || (import.meta.env.DEV ? DEV_DEMO_ORIGIN : PRODUCTION_DEMO_ORIGIN)).origin;
export const DEMO_HOST = new URL(DEMO_ORIGIN).host;

// The registries the visitor can switch between. The first one is shown when the page opens.
import indieApp from './examples/indie-app.registry.yaml?raw';
import mistakes from './examples/mistakes.registry.yaml?raw';
import noBanner from './examples/no-banner.registry.yaml?raw';

export interface Example {
  id: string;
  label: string;
  summary: string;
  yaml: string;
}

export const EXAMPLES: readonly Example[] = [
  {
    id: 'indie-app',
    label: 'Notes app',
    summary: 'Sign-in cookie, Plausible statistics from a preset, an embedded YouTube video.',
    yaml: indieApp,
  },
  {
    id: 'no-banner',
    label: 'No banner needed',
    summary: 'The same app with cookieless statistics on a legitimate interest and no embed.',
    yaml: noBanner,
  },
  {
    id: 'mistakes',
    label: 'With mistakes',
    summary: 'Three errors to fix, with line numbers and links to the rules.',
    yaml: mistakes,
  },
];

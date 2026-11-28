/**
 * The guided path: three steps above the demo, each a button that does the real thing
 * (the consent API, or the deliberate mistake), and one result line.
 *
 * The steps' state and the result are not remembered from the clicks: they are read from
 * what the inspector shows (summarizeGuide in model.ts), so they say what actually happened,
 * whichever way the visitor got there (a step, the banner, the preferences, the video).
 * Undeclared activity the demo did not cause (an injected CDN snippet, an extension) gets a
 * note of its own under the result: it completes no step and never replaces the result.
 */
import { STEPS, summarizeGuide, type GuideInput, type Line, type StepId, type StepState } from './model.ts';

export interface GuideOptions extends Omit<GuideInput, 'lines' | 'decided'> {
  decided: () => boolean;
  /** What each step's button does. */
  actions: Record<StepId, () => void>;
}

const STATUS_TEXT: Record<StepState, string> = { done: 'Done', current: 'Next', todo: '' };

/** Wires the step buttons and returns the function that redraws the bar from the inspector's lines. */
export function startGuide(options: GuideOptions): (lines: readonly Line[]) => void {
  const { decided, actions, ...input } = options;
  const result = document.getElementById('guide-result');
  const resultText = document.getElementById('guide-result-text');
  const environment = document.getElementById('guide-environment');

  for (const step of STEPS) {
    document.querySelector(`[data-step="${step}"] button`)?.addEventListener('click', actions[step]);
  }

  let drawn = '';
  return (lines) => {
    const summary = summarizeGuide({ ...input, decided: decided(), lines });
    const signature = JSON.stringify(summary);
    if (signature === drawn) return;
    drawn = signature;

    for (const step of STEPS) {
      const item = document.querySelector<HTMLElement>(`[data-step="${step}"]`);
      if (item === null) continue;
      const state = summary.steps[step];
      item.dataset.state = state;
      const button = item.querySelector('button');
      if (state === 'current') button?.setAttribute('aria-current', 'step');
      else button?.removeAttribute('aria-current');
      const status = item.querySelector('.step-status');
      if (status) status.textContent = STATUS_TEXT[state] === '' ? '' : `(${STATUS_TEXT[state]})`;
    }
    if (result) result.dataset.tone = summary.tone;
    if (resultText) resultText.textContent = summary.text;
    if (environment) {
      environment.hidden = summary.environment === null;
      environment.textContent = summary.environment ?? '';
    }
  };
}

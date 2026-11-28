/**
 * The inspector panel: what the page really does, live.
 *
 * It lives inside the demo page on purpose. The landing page embeds the demo in a
 * cross-origin iframe and cannot see into it, so everything is observed from here:
 *
 *  - consent per category, from CookieConsent;
 *  - requests to other origins, from PerformanceObserver resource entries;
 *  - cookies and localStorage keys present, polled (reads are never blocked by the guard);
 *  - what the inline guard decided, from `window.__ck_observed` (record mode);
 *  - what the Content-Security-Policy refused, from `securitypolicyviolation` events.
 *
 * Every line is judged against the guard manifest that `consent-kit build` generated from
 * the registry (see model.ts). The inspector only reads; it never changes what the page does.
 */
import {
  cookieNames,
  describeConsent,
  describeGuard,
  describeRequest,
  describeStored,
  describeViolation,
  type CategoryTitles,
  type GuardObservation,
  type IsAccepted,
  type Line,
  type Manifest,
} from './model.ts';

export interface InspectorOptions {
  manifest: Manifest;
  /** Every CookieConsent category, in display order. */
  categories: readonly { id: string; title: string; readOnly: boolean }[];
  isAccepted: IsAccepted;
  /** True once the visitor has made a choice in the banner. */
  decided: () => boolean;
  /** Called after every render with the lines shown outside the consent panel (the guided path reads them). */
  onRender?: (lines: readonly Line[]) => void;
}

const POLL_MS = 400;

declare global {
  interface Window {
    __ck_observed?: GuardObservation[];
    __ck_guard?: { mode: string };
  }
}

export function startInspector(options: InspectorOptions): void {
  const { manifest, categories, isAccepted, decided, onRender } = options;
  const titles: CategoryTitles = Object.fromEntries(categories.map(({ id, title }) => [id, title]));
  const lists = {
    consent: document.getElementById('list-consent'),
    requests: document.getElementById('list-requests'),
    storage: document.getElementById('list-storage'),
    guard: document.getElementById('list-guard'),
  };

  // Lines that accumulate: a request, a guard decision or a policy refusal is an event that
  // happened, judged once, when it happened. Cookies and consent are a state, redrawn.
  const requests = new Map<string, Line>();
  const stops = new Map<string, Line & { count: number }>();
  let guardSeen = 0;

  const addStop = (line: Line | null): void => {
    if (line === null) return;
    const known = stops.get(line.key);
    if (known) known.count += 1;
    else stops.set(line.key, { ...line, count: 1 });
  };

  if ('PerformanceObserver' in window) {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
        const line = describeRequest(entry, manifest, isAccepted, location.origin, titles);
        if (line !== null && !requests.has(line.key)) requests.set(line.key, line);
      }
      render();
    });
    observer.observe({ type: 'resource', buffered: true });
  }

  // Chrome also emits a resource timing entry for a request the policy refused. That request
  // never left the browser, so it is shown once, as a refusal, and not as a request.
  const refused = new Set<string>();
  document.addEventListener('securitypolicyviolation', (event) => {
    addStop(describeViolation(event));
    try {
      const url = new URL(event.blockedURI);
      refused.add(`request|${url.origin}${url.pathname}`);
    } catch {
      // "inline", "eval": not a request
    }
    render();
  });

  function readGuard(): void {
    const observed = window.__ck_observed;
    if (!Array.isArray(observed)) return;
    for (; guardSeen < observed.length; guardSeen += 1) {
      const observation = observed[guardSeen];
      if (observation !== undefined) addStop(describeGuard(observation, manifest, titles));
    }
  }

  function storedLines(): Line[] {
    const lines = cookieNames(document.cookie).map((name) => describeStored('cookie', name, manifest, isAccepted, titles));
    try {
      // Reading keys is not a write: neither the guard nor the facade is involved.
      const keys = Object.keys(window.localStorage).sort();
      for (const key of keys) lines.push(describeStored('localStorage', key, manifest, isAccepted, titles));
    } catch {
      // storage unavailable (e.g. blocked third-party storage in some browsers)
    }
    return lines;
  }

  const drawn = new Map<HTMLElement, string>();
  const panel = document.querySelector<HTMLElement>('.inspector');
  /** Keys of the lines already shown, per list: a key not in here is new. */
  const known = new Map<HTMLElement, Set<string>>();
  let firstRender = true;

  /**
   * Draws one list. Returns its first new line, if any. The detailed lists sit in a closed
   * <details> with a count; a list that gets a new line opens and highlights it, so each
   * click shows one obvious change. Problems already there on the first render open it too.
   */
  function draw(list: HTMLElement | null, lines: readonly (Line & { count?: number })[], empty: string): HTMLElement | undefined {
    if (list === null) return undefined;
    const signature = JSON.stringify(lines);
    if (drawn.get(list) === signature) return undefined;
    drawn.set(list, signature);

    const seen = known.get(list) ?? new Set<string>();
    known.set(list, seen);
    const fresh = new Set(firstRender ? [] : lines.filter((line) => !seen.has(line.key)).map((line) => line.key));
    for (const line of lines) seen.add(line.key);
    const items = lines.map((line) => item(line, fresh.has(line.key)));
    list.replaceChildren(...(lines.length === 0 ? [emptyItem(empty)] : items));

    const box = list.closest('details');
    if (box === null) return undefined;
    const problems = lines.filter((line) => line.tone === 'problem').length;
    const count = box.querySelector('.panel-count');
    if (count) {
      count.textContent = `(${lines.length})`;
      const flag = document.createElement('span');
      flag.className = 'panel-problems';
      flag.textContent = `${problems} problem${problems === 1 ? '' : 's'}`;
      if (problems > 0) count.append(' ', flag);
    }
    if (fresh.size > 0 || (firstRender && problems > 0)) box.open = true;
    return items.find((li) => li.classList.contains('is-new'));
  }

  /** Brings a line that just appeared into view, scrolling only the inspector, never the page around it. */
  function reveal(line: HTMLElement | undefined): void {
    if (line === undefined || panel === null || panel.scrollHeight <= panel.clientHeight) return;
    const box = panel.getBoundingClientRect();
    const at = line.getBoundingClientRect();
    if (at.top >= box.top && at.bottom <= box.bottom) return;
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    panel.scrollTo({ top: Math.max(0, at.top - box.top + panel.scrollTop - 48), behavior: smooth ? 'smooth' : 'auto' });
  }

  function render(): void {
    readGuard();
    draw(lists.consent, describeConsent(categories, decided(), isAccepted), 'No categories.');
    const sent = [...requests.values()].filter((line) => !refused.has(line.key));
    const stored = storedLines();
    const decisions = [...stops.values()];
    const fresh = [
      draw(lists.requests, sent, 'None yet. Nothing has left for another origin.'),
      draw(lists.storage, stored, 'None. This browser holds nothing for the demo.'),
      draw(lists.guard, decisions, 'Nothing to decide yet.'),
    ];
    // A problem first, else the first section that changed.
    reveal(fresh.find((line) => line?.classList.contains('tone-problem')) ?? fresh.find((line) => line !== undefined));
    firstRender = false;
    onRender?.([...sent, ...stored, ...decisions]);
  }

  render();
  window.setInterval(render, POLL_MS);
  window.addEventListener('cc:onConsent', render);
  window.addEventListener('cc:onChange', render);
}

function emptyItem(text: string): HTMLLIElement {
  const li = document.createElement('li');
  li.className = 'line empty';
  li.textContent = text;
  return li;
}

function item(line: Line & { count?: number }, fresh = false): HTMLLIElement {
  const li = document.createElement('li');
  li.className = `line tone-${line.tone}${fresh ? ' is-new' : ''}`;
  li.dataset.key = line.key;

  const verdict = document.createElement('span');
  verdict.className = 'verdict';
  verdict.textContent = line.verdict;

  const subject = document.createElement('span');
  subject.className = 'subject';
  subject.textContent = line.subject;
  // The subject shows host and a short path; the whole URL is a hover away.
  if (line.url !== undefined) subject.title = line.url;
  if (line.count !== undefined && line.count > 1) {
    const count = document.createElement('span');
    count.className = 'count';
    count.textContent = ` ×${line.count}`;
    subject.append(count);
  }
  // The registry entry it matched, on the subject's row: what the inspector is for.
  if (line.artefact !== undefined) {
    const artefact = document.createElement('code');
    artefact.className = 'artefact';
    artefact.title = 'Artefact id in privacy.registry.yaml';
    artefact.textContent = line.artefact;
    subject.append(' ', artefact);
  }

  const detail = document.createElement('span');
  detail.className = 'detail';
  detail.textContent = line.detail;

  li.append(verdict, subject, detail);
  return li;
}

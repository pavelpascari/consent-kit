// The playground's panels as HTML strings, from one pipeline result. The page renders them once at
// build time for the default example; the client renders them again on every edit. All text from
// the registry goes through escapeHtml or renderMarkdown.
import type { ValidationError } from '@consent-kit/schema';
import { escapeHtml, renderMarkdown } from './markdown';
import type { PipelineOk, PipelineResult } from './pipeline';

export const RULES_PAGE = '/docs/manual/reference/validation-rules/';

/** Rule id → the heading id of its section on the validation rules page. */
export type RuleAnchors = Readonly<Record<string, string>>;

export interface Panels {
  status: string;
  problems: string;
  banner: string;
  csp: string;
  policy: string;
  cookies: string;
}

export type PanelId = keyof Panels;

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function renderStatus(result: PipelineResult): string {
  if (!result.ok) {
    return `<p class="pg-status pg-status--error"><strong>${plural(result.errors.length, 'problem')}</strong> in the file. The panels below show the last version that validated.</p>`;
  }
  const consent = result.consentPurposes.length;
  if (consent === 0) {
    return (
      '<p class="pg-status pg-status--nobanner"><strong>No consent purposes: this app needs no banner.</strong> ' +
      'Nothing in the file asks for consent, so there is nothing for a banner to ask.</p>'
    );
  }
  return (
    `<p class="pg-status pg-status--ok"><strong>Valid.</strong> ${plural(result.registry.purposes.length, 'purpose')}, ` +
    `${consent} of them ${consent === 1 ? 'asks' : 'ask'} for consent, so the banner has ${plural(consent, 'toggle')}. ` +
    `${plural(result.registry.artefacts.length, 'artefact')} declared${result.presets.length ? `, some written by the ${result.presets.map(escapeHtml).join(', ')} preset${result.presets.length === 1 ? '' : 's'}` : ''}.</p>`
  );
}

export function renderProblems(result: PipelineResult, anchors: RuleAnchors): string {
  if (result.ok) return '<p class="pg-empty">No problems. Every rule passed.</p>';
  const items = result.errors.map((error) => problemItem(error, anchors));
  return `<ol class="pg-problems">${items.join('')}</ol>`;
}

function problemItem(error: ValidationError, anchors: RuleAnchors): string {
  const anchor = anchors[error.rule];
  const rule = `<code>${escapeHtml(error.rule)}</code>`;
  const ruleLink = anchor === undefined ? rule : `<a href="${RULES_PAGE}#${escapeHtml(anchor)}">${rule}<span class="site-visually-hidden"> (rule reference)</span></a>`;
  const where =
    error.line === undefined
      ? '<span class="pg-problem__line">Whole file</span>'
      : `<button type="button" class="pg-problem__line" data-line="${error.line}" data-column="${error.column ?? 1}">Line ${error.line}<span class="site-visually-hidden">, go to it in the editor</span></button>`;
  const path = error.path === '' ? '' : ` <span class="pg-problem__path">at <code>${escapeHtml(error.path)}</code></span>`;
  return `<li class="pg-problem">${where}<div><p>${escapeHtml(error.message)}</p><p class="pg-problem__meta">${ruleLink}${path}</p></div></li>`;
}

// --- the CookieConsent configuration ---------------------------------------------------------

interface Section {
  title?: string;
  description?: string;
  linkedCategory?: string;
  cookieTable?: { body?: Record<string, string>[] };
}

export function renderBanner(result: PipelineOk): string {
  const { config, locale } = result;
  if (result.consentPurposes.length === 0) {
    return (
      '<p class="pg-nobanner">No banner. Every purpose is necessary or based on a legitimate interest, so there is nothing to ask. ' +
      'The configuration consent-kit generates has only the read-only <code>necessary</code> category.</p>' +
      rawConfig(result)
    );
  }
  const translation = config.language.translations[locale] ?? Object.values(config.language.translations)[0];
  const sections = ((translation?.preferencesModal as { sections?: Section[] } | undefined)?.sections ?? []).filter((section) => section.linkedCategory);
  const modal = translation?.consentModal as { title?: string; description?: string } | undefined;
  const categories = Object.entries(config.categories ?? {}).map(([id, category]) => {
    const section = sections.find((candidate) => candidate.linkedCategory === id);
    const services = Object.entries((category as { services?: Record<string, { label?: string }> }).services ?? {});
    const readOnly = (category as { readOnly?: boolean }).readOnly === true;
    const cookies = section?.cookieTable?.body ?? [];
    return (
      `<li class="pg-category"><div class="pg-category__head"><h4>${escapeHtml(section?.title ?? id)}</h4>` +
      `<span class="pg-badge ${readOnly ? 'pg-badge--on' : 'pg-badge--off'}">${readOnly ? 'Always on' : 'Off until accepted'}</span></div>` +
      (section?.description ? `<p>${escapeHtml(section.description)}</p>` : '') +
      `<p class="pg-category__meta">Category <code>${escapeHtml(id)}</code>` +
      (services.length ? `, services: ${services.map(([serviceId, service]) => `${escapeHtml(service.label ?? serviceId)} (<code>${escapeHtml(serviceId)}</code>)`).join(', ')}` : '') +
      '</p>' +
      (cookies.length ? `<p class="pg-category__meta">Cookies: ${cookies.map((cookie) => `<code>${escapeHtml(cookie.name ?? '')}</code> (${escapeHtml(cookie.duration ?? '')})`).join(', ')}</p>` : '') +
      '</li>'
    );
  });
  return (
    `<div class="pg-modal"><p class="pg-modal__title">${escapeHtml(modal?.title ?? '')}</p><p>${escapeHtml(modal?.description ?? '')}</p></div>` +
    `<ul class="pg-categories">${categories.join('')}</ul>` +
    `<p class="pg-note">Opt-in: every optional category starts off. Revision ${config.revision}; ${config.respectGpc ? 'a Global Privacy Control signal counts as a rejection' : 'Global Privacy Control is ignored'}.</p>` +
    rawConfig(result)
  );
}

function rawConfig(result: PipelineOk): string {
  return `<details class="pg-raw"><summary>The configuration as JSON</summary><pre><code>${escapeHtml(JSON.stringify(result.config, null, 2))}</code></pre></details>`;
}

// --- Content-Security-Policy -----------------------------------------------------------------

export function renderCsp(result: PipelineOk): string {
  const { csp } = result;
  const directives = csp.header
    .split(/;\s*/)
    .filter(Boolean)
    .map((directive) => {
      const [name, ...sources] = directive.split(' ');
      return `<span class="pg-csp__directive"><span class="pg-csp__name">${escapeHtml(name ?? '')}</span> ${escapeHtml(sources.join(' '))};</span>`;
    })
    .join('');
  const deviations =
    result.cspDeviations.length === 0
      ? '<p class="pg-empty">No deviations: the policy is as strict as consent-kit makes it. Every origin in it comes from a declared artefact.</p>'
      : `<p>Deviations from the strict default:</p><ul class="pg-deviations">${result.cspDeviations.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`;
  return (
    `<p><span class="pg-badge ${csp.level === 'strict' ? 'pg-badge--on' : 'pg-badge--off'}">${csp.level === 'strict' ? 'Strict' : 'Loosened'}</span> ` +
    `Sent as <code>${escapeHtml(csp.headerName)}</code>.</p>` +
    `<pre class="pg-csp"><code>${directives}</code></pre>` +
    deviations
  );
}

// --- documents --------------------------------------------------------------------------------

const DRAFT_STAMP =
  '<p class="pg-stamp" role="note"><strong>Unreviewed draft. Not legal advice.</strong> Generated from the file above with consent-kit\'s phrase library. ' +
  'No lawyer has reviewed this text for your app; have it reviewed before you publish it.</p>';

export function renderPolicy(result: PipelineOk): string {
  const gaps = result.documents.gaps.filter((gap) => gap.documents.includes('privacy-policy'));
  const gapList = gaps.length
    ? `<details class="pg-gaps"><summary>${plural(gaps.length, 'gap')} the draft points out</summary><ul>${gaps.map((gap) => `<li><code>${escapeHtml(gap.subject)}</code>: ${escapeHtml(gap.message)}</li>`).join('')}</ul></details>`
    : '';
  return `${DRAFT_STAMP}${gapList}<div class="pg-doc">${renderMarkdown(result.privacyPolicy, 2)}</div>`;
}

export function renderCookies(result: PipelineOk): string {
  return `${DRAFT_STAMP}<div class="pg-doc">${renderMarkdown(result.cookieTable, 2)}</div>`;
}

/** Every panel. When the file is invalid, the derived panels come from `lastValid`, if there is one. */
export function renderPanels(result: PipelineResult, anchors: RuleAnchors, lastValid?: PipelineOk): Panels {
  const derived = result.ok ? result : lastValid;
  const none = '<p class="pg-empty">Fix the problems to see this.</p>';
  return {
    status: renderStatus(result),
    problems: renderProblems(result, anchors),
    banner: derived ? renderBanner(derived) : none,
    csp: derived ? renderCsp(derived) : none,
    policy: derived ? renderPolicy(derived) : none,
    cookies: derived ? renderCookies(derived) : none,
  };
}

/**
 * Rule id → section heading id, read from the validation rules page: each `## Heading` is
 * followed by a table whose first column is the rule id in backticks. Run at build time.
 */
export function ruleAnchorsFrom(markdown: string): Record<string, string> {
  const anchors: Record<string, string> = {};
  let section: string | undefined;
  for (const line of markdown.split('\n')) {
    const heading = /^##\s+(.+)$/.exec(line);
    if (heading) section = slug(heading[1] ?? '');
    const rule = /^\|\s*`([a-z-]+\/[a-z-]+)`\s*\|/.exec(line);
    if (rule && section) anchors[rule[1] ?? ''] = section;
  }
  return anchors;
}

/** The heading id Starlight (github-slugger) gives a plain-text heading. */
function slug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-');
}

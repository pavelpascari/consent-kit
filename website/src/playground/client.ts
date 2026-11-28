// The playground in the browser: re-runs consent-kit on every edit (debounced) and redraws the
// panels. Loaded on demand by loader.ts, so the page paints from the build-time render first.
import { EXAMPLES } from './examples';
import { runPipeline, type PipelineOk } from './pipeline';
import { renderPanels, type PanelId, type RuleAnchors } from './render';

const DEBOUNCE_MS = 250;
const DERIVED: readonly PanelId[] = ['banner', 'csp', 'policy', 'cookies'];

export function startPlayground(root: HTMLElement, pickedExample?: string): void {
  const editor = root.querySelector<HTMLTextAreaElement>('[data-editor]');
  const gutter = root.querySelector<HTMLElement>('[data-gutter]');
  if (!editor || !gutter) return;
  const anchors = JSON.parse(root.dataset.ruleAnchors ?? '{}') as RuleAnchors;
  const panels = new Map<PanelId, HTMLElement>();
  for (const element of root.querySelectorAll<HTMLElement>('[data-panel]')) panels.set(element.dataset.panel as PanelId, element);
  const exampleButtons = [...root.querySelectorAll<HTMLButtonElement>('[data-example]')];

  let lastValid: PipelineOk | undefined;
  let errorLines = new Set<number>();
  let lineCount = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rendered = editor.defaultValue;
  let current = exampleButtons.find((button) => button.getAttribute('aria-pressed') === 'true')?.dataset.example ?? EXAMPLES[0]?.id ?? '';
  /** Edited text per example, so switching away and back keeps the visitor's changes. */
  const drafts = new Map<string, string>();

  function update(): void {
    timer = undefined;
    const text = editor!.value;
    if (text === rendered && lastValid !== undefined) return;
    rendered = text;
    const result = runPipeline(text);
    if (result.ok) lastValid = result;
    const html = renderPanels(result, anchors, lastValid);
    for (const [id, element] of panels) {
      element.innerHTML = html[id];
      if (DERIVED.includes(id)) element.toggleAttribute('data-stale', !result.ok);
    }
    root.toggleAttribute('data-invalid', !result.ok);
    root.toggleAttribute('data-no-banner', result.ok && result.consentPurposes.length === 0);
    errorLines = new Set(result.ok ? [] : result.errors.flatMap((error) => (error.line === undefined ? [] : [error.line])));
    drawGutter(true);
  }

  function schedule(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(update, DEBOUNCE_MS);
    drawGutter(false);
  }

  function drawGutter(force: boolean): void {
    const lines = editor!.value.split('\n').length;
    if (!force && lines === lineCount) return;
    lineCount = lines;
    let html = '';
    for (let line = 1; line <= lines; line++) html += errorLines.has(line) ? `<span class="pg-gutter__error">${line}</span>\n` : `${line}\n`;
    gutter!.innerHTML = html;
    gutter!.scrollTop = editor!.scrollTop;
  }

  function goToLine(line: number, column: number): void {
    const lines = editor!.value.split('\n');
    const index = Math.max(0, Math.min(lines.length, line) - 1);
    let start = 0;
    for (let i = 0; i < index; i++) start += (lines[i]?.length ?? 0) + 1;
    const end = start + (lines[index]?.length ?? 0);
    editor!.focus();
    editor!.setSelectionRange(Math.min(end, start + Math.max(0, column - 1)), end);
    const lineHeight = parseFloat(getComputedStyle(editor!).lineHeight) || 20;
    editor!.scrollTop = Math.max(0, (index - 3) * lineHeight);
  }

  function selectExample(id: string): void {
    const example = EXAMPLES.find((candidate) => candidate.id === id);
    if (!example || id === current) return;
    if (editor!.value !== EXAMPLES.find((candidate) => candidate.id === current)?.yaml) drafts.set(current, editor!.value);
    else drafts.delete(current);
    current = id;
    editor!.value = drafts.get(id) ?? example.yaml;
    editor!.scrollTop = 0;
    for (const button of exampleButtons) button.setAttribute('aria-pressed', String(button.dataset.example === id));
    if (timer !== undefined) clearTimeout(timer);
    update();
  }

  editor.addEventListener('input', schedule);
  editor.addEventListener('scroll', () => {
    gutter.scrollTop = editor.scrollTop;
  });
  root.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const lineButton = target?.closest<HTMLElement>('[data-line]');
    if (lineButton) goToLine(Number(lineButton.dataset.line), Number(lineButton.dataset.column ?? 1));
    const exampleButton = target?.closest<HTMLElement>('[data-example]');
    if (exampleButton?.dataset.example) selectExample(exampleButton.dataset.example);
  });

  root.setAttribute('data-live', '');
  // The build rendered the default example. If the visitor typed before this loaded, catch up.
  rendered = '';
  update();
  if (pickedExample) selectExample(pickedExample);
}

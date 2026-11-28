export interface DisableComment {
  /** `eslint-disable` (block, until re-enabled), `eslint-disable-line` or `eslint-disable-next-line`. */
  directive: 'eslint-disable' | 'eslint-disable-line' | 'eslint-disable-next-line';
  /** 1-based line on which the comment starts. */
  line: number;
  /** Every rule the comment names, as written. */
  rules: string[];
  /** The text after `--`, trimmed. Absent when there is none. */
  reason?: string;
  missingReason: boolean;
}

export const RULE_ID = '@consent-kit/no-raw-storage';

const DIRECTIVE = /^\s*(eslint-disable(?:-next-line|-line)?)(?=\s|$)([\s\S]*)$/;
const REASON_SEPARATOR = /\s-{2,}\s/;

/**
 * Every `eslint-disable*` comment in `sourceText` that names the rule, for the audit:
 * the spec requires each exception to carry a reason (`-- why`), and reports them all.
 *
 * Follows ESLint's own directive grammar: `eslint-disable` only counts in a block
 * comment, the `-line` forms in either kind, rules are comma-separated, and the
 * reason is whatever follows the first ` -- `.
 *
 * Not covered: a bare `eslint-disable` that names no rules (it silences this rule
 * too, but is not specific to it), and config-level `rules: { ...: 'off' }`.
 *
 * Comments are found with a small scanner that skips string and template literals,
 * not a full parser, so it works on any JS/TS/JSX dialect without a parser dependency.
 * It does not recognise regex literals: one containing a quote or `//` can hide or
 * fake a comment on the same line.
 */
export function findDisableComments(sourceText: string, ruleId: string = RULE_ID): DisableComment[] {
  const found: DisableComment[] = [];
  for (const comment of comments(sourceText)) {
    const match = DIRECTIVE.exec(comment.text);
    if (!match) continue;
    const directive = match[1] as DisableComment['directive'];
    if (directive === 'eslint-disable' && !comment.block) continue;
    const rest = match[2]!;
    const separator = REASON_SEPARATOR.exec(` ${rest} `);
    const ruleList = separator ? ` ${rest} `.slice(0, separator.index) : rest;
    const rules = ruleList.split(',').map((rule) => rule.trim()).filter((rule) => rule !== '');
    if (!rules.includes(ruleId)) continue;
    const reason = separator ? ` ${rest} `.slice(separator.index + separator[0].length).trim() : '';
    found.push({ directive, line: comment.line, rules, ...(reason !== '' ? { reason } : {}), missingReason: reason === '' });
  }
  return found;
}

/** Comments in source order, with their inner text. */
function* comments(text: string): Generator<{ text: string; line: number; block: boolean }> {
  let line = 1;
  let i = 0;
  /** Brace depth inside each open `${` of a template literal, innermost last. */
  const templates: number[] = [];

  const skipTemplateText = (): void => {
    while (i < text.length) {
      const c = text[i];
      if (c === '\\') i += 2;
      else if (c === '`') {
        i++;
        return;
      } else if (c === '$' && text[i + 1] === '{') {
        i += 2;
        templates.push(0);
        return;
      } else {
        if (c === '\n') line++;
        i++;
      }
    }
  };

  while (i < text.length) {
    const c = text[i]!;
    const next = text[i + 1];
    if (c === '\n') {
      line++;
      i++;
    } else if (c === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? text.length : end;
      yield { text: text.slice(i + 2, stop), line, block: false };
      i = stop;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? text.length : end;
      const body = text.slice(i + 2, stop);
      yield { text: body, line, block: true };
      line += body.split('\n').length - 1;
      i = stop + 2;
    } else if (c === '"' || c === "'") {
      i++;
      // An unterminated string ends at the line break, which bounds the damage of a misread quote.
      while (i < text.length && text[i] !== c && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
      if (text[i] === c) i++;
    } else if (c === '`') {
      i++;
      skipTemplateText();
    } else if (templates.length > 0 && c === '{') {
      templates[templates.length - 1]!++;
      i++;
    } else if (templates.length > 0 && c === '}') {
      if (templates[templates.length - 1] === 0) {
        templates.pop();
        i++;
        skipTemplateText();
      } else {
        templates[templates.length - 1]!--;
        i++;
      }
    } else {
      i++;
    }
  }
}

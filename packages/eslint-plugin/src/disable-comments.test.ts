import { describe, expect, it } from 'vitest';
import { findDisableComments } from './index.ts';

describe('findDisableComments', () => {
  it('finds every directive form that names the rule, with line and reason', () => {
    const source = [
      "// eslint-disable-next-line @consent-kit/no-raw-storage -- legacy key, removed in v3",
      "localStorage.getItem('a');",
      "document.cookie; // eslint-disable-line @consent-kit/no-raw-storage -- reads the server's CSRF cookie",
      '/* eslint-disable @consent-kit/no-raw-storage -- vendored shim */',
      'sessionStorage.clear();',
      '/* eslint-enable @consent-kit/no-raw-storage */',
      '/* eslint-disable-next-line',
      '   no-console, @consent-kit/no-raw-storage',
      '   -- multi-line',
      '   reason */',
      'x();',
    ].join('\n');
    expect(findDisableComments(source)).toEqual([
      { directive: 'eslint-disable-next-line', line: 1, rules: ['@consent-kit/no-raw-storage'], reason: 'legacy key, removed in v3', missingReason: false },
      { directive: 'eslint-disable-line', line: 3, rules: ['@consent-kit/no-raw-storage'], reason: "reads the server's CSRF cookie", missingReason: false },
      { directive: 'eslint-disable', line: 4, rules: ['@consent-kit/no-raw-storage'], reason: 'vendored shim', missingReason: false },
      { directive: 'eslint-disable-next-line', line: 7, rules: ['no-console', '@consent-kit/no-raw-storage'], reason: 'multi-line\n   reason', missingReason: false },
    ]);
  });

  it('flags a missing or empty reason', () => {
    const source = '// eslint-disable-next-line @consent-kit/no-raw-storage\na();\n/* eslint-disable-line @consent-kit/no-raw-storage -- */\n// eslint-disable-line @consent-kit/no-raw-storage --';
    expect(findDisableComments(source)).toEqual([
      { directive: 'eslint-disable-next-line', line: 1, rules: ['@consent-kit/no-raw-storage'], missingReason: true },
      { directive: 'eslint-disable-line', line: 3, rules: ['@consent-kit/no-raw-storage'], missingReason: true },
      { directive: 'eslint-disable-line', line: 4, rules: ['@consent-kit/no-raw-storage'], missingReason: true },
    ]);
  });

  it('ignores comments that do not disable this rule', () => {
    const source = [
      '// eslint-disable-next-line no-console -- @consent-kit/no-raw-storage is mentioned only in the reason',
      '/* eslint-enable @consent-kit/no-raw-storage */',
      '// eslint-disable @consent-kit/no-raw-storage -- a line comment cannot carry a block disable',
      '// see @consent-kit/no-raw-storage',
      '/* eslint-disable */',
      '// eslint-disable-next-line @consent-kit/no-raw-storage-extra, other/no-raw-storage',
    ].join('\n');
    expect(findDisableComments(source)).toEqual([]);
  });

  it('ignores directive text inside string and template literals, but not inside template expressions', () => {
    const source = [
      "const a = '// eslint-disable-line @consent-kit/no-raw-storage';",
      'const b = "/* eslint-disable @consent-kit/no-raw-storage */ it\'s";',
      'const c = `',
      '  // eslint-disable-next-line @consent-kit/no-raw-storage',
      '  ${ fn({ k: `}` }) /* eslint-disable-line @consent-kit/no-raw-storage -- real */ }',
      '  // eslint-disable-line @consent-kit/no-raw-storage',
      '`;',
      "const url = 'http://example.com'; // eslint-disable-line @consent-kit/no-raw-storage -- after a string",
    ].join('\n');
    expect(findDisableComments(source)).toEqual([
      { directive: 'eslint-disable-line', line: 5, rules: ['@consent-kit/no-raw-storage'], reason: 'real', missingReason: false },
      { directive: 'eslint-disable-line', line: 8, rules: ['@consent-kit/no-raw-storage'], reason: 'after a string', missingReason: false },
    ]);
  });

  it('accepts another rule id, for a plugin registered under a different namespace', () => {
    expect(findDisableComments('// eslint-disable-line ck/no-raw-storage -- x', 'ck/no-raw-storage')).toHaveLength(1);
    expect(findDisableComments('// eslint-disable-line ck/no-raw-storage -- x')).toEqual([]);
  });
});

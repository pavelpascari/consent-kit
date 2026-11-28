import type { ErrorObject } from 'ajv';
import { LineCounter, isNode, parseDocument } from 'yaml';
import type { RuleCode, ValidationError, ValidationResult } from './errors.ts';
import { checkSemanticRules } from './rules.ts';
import { validate as compiledSchemaValidator } from './registry-validator.gen.ts';
import { resolvePresets } from './presets/resolve.ts';
import type { AppliedPreset, PresetCatalogue } from './presets/types.ts';
import type { Registry, RegistrySource } from './types.ts';

export interface ValidateOptions {
  /**
   * The preset catalogue the registry's `presets` entries are resolved against
   * (`@consent-kit/presets` exports the built-in one, and a `parseRegistry`
   * already bound to it). Without it, a registry that uses presets is invalid.
   */
  presets?: PresetCatalogue;
}

/** An Ajv validate function: true, or false with the problems in `errors`. */
interface SchemaValidator {
  (data: unknown): data is RegistrySource;
  errors?: ErrorObject[] | null;
}

/**
 * The registry schema (`schema.ts`), compiled ahead of time by
 * `scripts/generate-validator.ts`. Compiling it here with Ajv would need
 * `new Function`, which a strict Content-Security-Policy refuses.
 */
const validateSchema = compiledSchemaValidator as SchemaValidator;

/**
 * Validates an already-parsed registry (e.g. the result of a YAML parse).
 * Never throws for invalid input. Schema errors are reported first; the
 * semantic rules only run once the structure is sound.
 *
 * A registry that adopts presets is expanded first (`resolvePresets`), and the
 * expanded registry is what gets validated and returned: `registry` is always
 * plain, and `presets` says where its expanded entries came from.
 */
export function validateRegistry(input: unknown, options: ValidateOptions = {}): ValidationResult {
  if (!validateSchema(input)) {
    return { ok: false, errors: schemaErrors(validateSchema.errors ?? [], input) };
  }
  if (input.presets === undefined) return checked(input);

  const { presets: uses, ...plain } = input;
  if (uses.length === 0) return checked(plain);
  if (options.presets === undefined) {
    return {
      ok: false,
      errors: [
        {
          rule: 'preset/unresolved',
          path: '/presets',
          message:
            'This registry adopts presets, but the validator was given no preset catalogue. Use parseRegistry / validateRegistry from @consent-kit/presets (the consent-kit CLI does), or pass { presets: catalogue }.',
        },
      ],
    };
  }

  const resolved = resolvePresets(input, options.presets);
  if (!resolved.ok) return { ok: false, errors: resolved.errors };
  const { registry, applied, overrides, warnings } = resolved;
  const relocate = relocator(input, registry, applied);
  // An override can break the shape of an expanded entry, so the schema runs again.
  if (!validateSchema(registry)) {
    return { ok: false, errors: schemaErrors(validateSchema.errors ?? [], registry).map(relocate) };
  }
  const result = checked(registry);
  if (!result.ok) return { ok: false, errors: result.errors.map(relocate) };
  return { ok: true, registry, presets: { applied, overrides, warnings } };
}

function checked(registry: Registry): ValidationResult {
  const errors = checkSemanticRules(registry);
  return errors.length === 0 ? { ok: true, registry } : { ok: false, errors };
}

/**
 * Errors about an expanded entry point at an index the source file does not
 * have. They are moved to the `presets` entry the entry came from.
 */
function relocator(source: RegistrySource, expanded: Registry, applied: readonly AppliedPreset[]): (error: ValidationError) => ValidationError {
  return (error) => {
    const match = /^\/(processors|artefacts)\/(\d+)/.exec(error.path);
    if (!match) return error;
    const section = match[1] as 'processors' | 'artefacts';
    const index = Number(match[2]);
    if (index < source[section].length) return error;
    const id = expanded[section][index]?.id;
    const origin = applied.find((entry) => (section === 'processors' ? entry.processor.id === id : entry.artefacts.some((artefact) => artefact.id === id)));
    if (!origin) return error;
    return {
      ...error,
      path: `/presets/${origin.index}`,
      message: `${error.message} (This entry is written by preset "${origin.preset}@${origin.version}"; correct it under "overrides", "ids" or "with" of that presets entry.)`,
    };
  };
}

/**
 * Parses the text of a `privacy.registry.yaml` and validates it.
 * Never throws for invalid input. Errors carry `line`/`column` where the
 * path can be traced back to the source.
 */
export function parseRegistry(yamlText: string, options: ValidateOptions = {}): ValidationResult {
  const lineCounter = new LineCounter();
  const document = parseDocument(yamlText, { lineCounter, prettyErrors: false });
  if (document.errors.length > 0) {
    return {
      ok: false,
      errors: document.errors.map((error) => {
        const { line, col } = lineCounter.linePos(error.pos[0]);
        return {
          rule: 'yaml/syntax',
          path: '',
          message: `Invalid YAML at line ${line}, column ${col}: ${error.message}. Fix the syntax; nothing else is checked until the file parses.`,
          line,
          column: col,
        };
      }),
    };
  }

  let data: unknown;
  try {
    data = document.toJS();
  } catch (error) {
    // E.g. an alias expansion limit. Not expected for a registry, but must not throw.
    const reason = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      errors: [{ rule: 'yaml/syntax', path: '', message: `The YAML could not be read: ${reason}.` }],
    };
  }

  const result = validateRegistry(data, options);
  if (result.ok) return result;
  return {
    ok: false,
    errors: result.errors.map((error) => {
      const position = locate(error.path);
      return position === undefined ? error : { ...error, ...position };
    }),
  };

  /** Source position of the deepest existing node on the path. */
  function locate(path: string): { line: number; column: number } | undefined {
    const segments = path === '' ? [] : path.slice(1).split('/').map(unescapePointer);
    for (let length = segments.length; length >= 0; length--) {
      const node = document.getIn(segments.slice(0, length), true);
      if (isNode(node) && node.range) {
        const { line, col } = lineCounter.linePos(node.range[0]);
        return { line, column: col };
      }
    }
    return undefined;
  }
}

// --- ajv error translation ---------------------------------------------------

function schemaErrors(ajvErrors: ErrorObject[], input: unknown): ValidationError[] {
  const errors: ValidationError[] = [];
  const seen = new Set<string>();
  for (const ajvError of ajvErrors) {
    const error = translate(ajvError, input);
    if (error === undefined) continue;
    const key = `${error.rule} ${error.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    errors.push(error);
  }
  return errors;
}

function translate(error: ErrorObject, input: unknown): ValidationError | undefined {
  const path = error.instancePath;
  const field = lastSegment(path);
  const where = path === '' ? 'The registry' : path;

  // Noise: "if" only repeats what the "then" branch reports, and the branches
  // of an exactly-one-of are summarised by the "oneOf" error itself.
  if (error.keyword === 'if' || error.schemaPath.includes('/oneOf/')) return undefined;

  switch (error.keyword) {
    case 'required': {
      const missing = String(error.params.missingProperty);
      const missingPath = `${path}/${escapePointer(missing)}`;
      if (missing === 'purposes' && /^\/artefacts\/\d+$/.test(path)) {
        return { rule: 'artefact/no-purpose', path: missingPath, message: noPurposeMessage(artefactId(input, path)) };
      }
      if (missing === 'purpose' && /^\/collectionPoints\/\d+\/fields\/\d+$/.test(path)) {
        return {
          rule: 'collection-field/no-purpose',
          path: missingPath,
          message: 'This field has no purpose. Every collected field needs one: set purpose to the id of a declared purpose.',
        };
      }
      return make('schema/required', missingPath, `${where} is missing the required field "${missing}". Add it.`);
    }
    case 'additionalProperties': {
      const extra = String(error.params.additionalProperty);
      return make(
        'schema/unknown-property',
        `${path}/${escapePointer(extra)}`,
        `"${extra}" is not a known field here. Remove it or check the spelling.`,
      );
    }
    case 'propertyNames':
      if (/^\/(dataCategories|dataSubjectCategories|retentionEvents)$/.test(path)) {
        return patternError(`${path}/${escapePointer(String(error.params.propertyName))}`, '', `The key "${error.params.propertyName}" of ${path}`);
      }
      return make(
        'schema/format',
        `${path}/${escapePointer(String(error.params.propertyName))}`,
        `"${error.params.propertyName}" is not a valid locale. Use a language tag such as "en" or "de" as the key.`,
      );
    case 'type':
      return make('schema/type', path, `${where} must be of type ${error.params.type}.`);
    case 'enum':
      return make(
        'schema/enum',
        path,
        `${where} must be one of: ${(error.params.allowedValues as unknown[]).join(', ')}.`,
      );
    case 'const':
      return make('schema/enum', path, `${where} must be ${JSON.stringify(error.params.allowedValue)}; no other value is supported.`);
    case 'oneOf': {
      if (field === 'dpo') {
        return make('schema/format', path, `${where} must be false (no data protection officer is designated) or an object with "contact" and, optionally, "name".`);
      }
      if (field === 'automatedDecisionMaking') {
        return make(
          'schema/format',
          path,
          `${where} must be false (no automated decision-making or profiling) or an object with "logic" and "consequences", each a text per locale. "true" alone is not enough: Art. 13(2)(f) GDPR asks for both.`,
        );
      }
      if (path === '/receipts') {
        return make(
          'schema/exactly-one-of',
          path,
          `${where} must set exactly one of "endpoint" (where receipts are sent) or "optOut" (no receipts, with a reason), not both and not neither.`,
        );
      }
      const [a, b] = /^\/artefacts\/\d+$/.test(path) && kindAt(input, path) === 'storage'
        ? ['key', 'pattern']
        : ['name', 'pattern'];
      return make(
        'schema/exactly-one-of',
        path,
        `${where} must set exactly one of "${a}" (exact match) or "${b}" (regular expression), not both and not neither.`,
      );
    }
    case 'minItems':
      if (/^\/artefacts\/\d+\/purposes$/.test(path)) {
        return make('artefact/no-purpose', path, noPurposeMessage(artefactId(input, parentPath(path))));
      }
      return make('schema/format', path, `${where} must have at least ${error.params.limit} item(s).`);
    case 'uniqueItems':
      return make('schema/format', path, `${where} lists the same value twice. Remove the duplicate.`);
    case 'minLength':
    case 'minProperties':
      return make('schema/format', path, `${where} must not be empty.`);
    case 'minimum':
      return make('schema/format', path, `${where} must be at least ${error.params.limit}.`);
    case 'pattern':
      return patternError(path, field, where, input);
    default:
      return make('schema/format', path, `${where} ${error.message ?? 'is invalid'}.`);
  }
}

function patternError(path: string, field: string, where: string, input?: unknown): ValidationError {
  if (field === 'retention') {
    return make(
      'purpose/invalid-retention',
      path,
      `${where} is not a valid retention. Use "session", "until-withdrawn", a number of days or years such as "30d" or "3y", or days or years after a project event such as "30d-after-closed".`,
    );
  }
  if (field === 'duration' && kindAt(input, parentPath(path)) === 'storage') {
    return make(
      'storage/invalid-duration',
      path,
      `${where} is not a valid storage duration. Use "persistent" (kept until deleted) or a number of days such as "30d".`,
    );
  }
  if (field === 'duration') {
    return make(
      'cookie/invalid-duration',
      path,
      `${where} is not a valid cookie duration. Use "session" or a number of days such as "365d".`,
    );
  }
  if (field === 'reportTo') {
    return make('schema/format', path, `${where} must be a reporting group name of letters, digits, "-" and "_", such as "csp".`);
  }
  if (field === 'country') {
    return make('schema/format', path, `${where} must be an upper-case ISO 3166-1 alpha-2 country code such as "DE" or "US".`);
  }
  if (field === 'defaultLocale' || /^\/locales\/\d+$/.test(path)) {
    return make('schema/format', path, `${where} must be a language tag such as "en", "de" or "pt-BR".`);
  }
  // Everything else with a pattern is an id or a reference to one.
  return make(
    'schema/id-format',
    path,
    `${where} is not a valid id. Ids start with a lowercase letter and contain only lowercase letters, digits, "-" and "_" (e.g. "analytics", "correction_reply").`,
  );
}

function noPurposeMessage(artefactId: string | undefined): string {
  const subject = artefactId === undefined ? 'This artefact' : `Artefact "${artefactId}"`;
  return `${subject} is not bound to any purpose, so it would always be blocked. List at least one purpose id under purposes.`;
}

function make(rule: RuleCode, path: string, message: string): ValidationError {
  return { rule, path, message };
}

function escapePointer(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function unescapePointer(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~');
}

function lastSegment(path: string): string {
  return unescapePointer(path.slice(path.lastIndexOf('/') + 1));
}

function parentPath(path: string): string {
  return path.slice(0, path.lastIndexOf('/'));
}

function valueAt(input: unknown, path: string): unknown {
  let value = input;
  for (const segment of path === '' ? [] : path.slice(1).split('/').map(unescapePointer)) {
    if (typeof value !== 'object' || value === null) return undefined;
    value = (value as Record<string, unknown>)[segment];
  }
  return value;
}

function stringProperty(input: unknown, path: string, key: string): string | undefined {
  const value = valueAt(input, `${path}/${key}`);
  return typeof value === 'string' ? value : undefined;
}

const artefactId = (input: unknown, path: string) => stringProperty(input, path, 'id');
const kindAt = (input: unknown, path: string) => stringProperty(input, path, 'kind');

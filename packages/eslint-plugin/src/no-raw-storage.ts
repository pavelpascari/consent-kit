import type { Rule, Scope } from 'eslint';

export const RAW_APIS = ['document.cookie', 'localStorage', 'sessionStorage', 'cookieStore', 'indexedDB.open', 'navigator.sendBeacon'] as const;
export type RawApi = (typeof RAW_APIS)[number];

export interface NoRawStorageOptions {
  /** Raw APIs to permit. */
  allow?: RawApi[];
  /** Import path of the project's facade module, shown in messages. */
  facadeModule?: string;
  /** Name of the facade object, used in messages and suggestions. */
  facadeName?: string;
}

/**
 * ESTree as seen through any parser: espree and @typescript-eslint/parser produce
 * different node sets, so the rule reads nodes structurally instead of via one parser's types.
 */
interface AnyNode {
  type: string;
  parent?: AnyNode;
  [key: string]: any;
}

/** Names through which the global object is reachable. */
const GLOBAL_OBJECTS = new Set(['window', 'globalThis', 'self']);
/** Globals that are forbidden outright. */
const STORES = new Set(['localStorage', 'sessionStorage', 'cookieStore']);
/** Globals with a single forbidden member. */
const MEMBERS: Record<string, string> = { document: 'cookie', indexedDB: 'open', navigator: 'sendBeacon' };
const TRACKED = new Set([...GLOBAL_OBJECTS, ...STORES, ...Object.keys(MEMBERS)]);

/** Expression wrappers that do not change which object is being accessed. */
const TRANSPARENT = new Set(['TSAsExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'TSSatisfiesExpression', 'ChainExpression']);

const WEB_STORAGE_METHODS: Record<string, { method: string; args: number; params: string }> = {
  getItem: { method: 'get', args: 1, params: 'key' },
  setItem: { method: 'set', args: 2, params: 'key, value' },
  removeItem: { method: 'remove', args: 1, params: 'key' },
};
const COOKIE_STORE_METHODS: Record<string, string> = { get: 'get(name)', getAll: 'get(name)', set: 'set(name, value)', delete: 'remove(name)' };

export const noRawStorage: Rule.RuleModule = {
  meta: {
    type: 'problem',
    hasSuggestions: true,
    docs: {
      description: 'Forbid raw browser storage and beacon APIs in first-party code; use the generated consent-kit storage facade.',
    },
    schema: [
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          allow: { type: 'array', uniqueItems: true, items: { enum: [...RAW_APIS] } },
          facadeModule: { type: 'string' },
          facadeName: { type: 'string' },
        },
      },
    ],
    messages: {
      useFacade: "Raw `{{api}}` bypasses the consent registry. Use `{{replacement}}` from '{{module}}' instead.",
      noFacade:
        "Raw `{{api}}` bypasses the consent registry and has no facade equivalent yet. Check consent for the declared endpoint first, then disable this rule for the line with a reason: `// eslint-disable-next-line {{ruleId}} -- <reason>`.",
      suggestFacade: 'Replace with `{{replacement}}` (values are JSON-serialised and writes return a result instead of throwing).',
    },
  },

  create(context) {
    const options: NoRawStorageOptions = context.options[0] ?? {};
    const allowed = new Set<string>(options.allow ?? []);
    const facadeModule = options.facadeModule ?? './storage.gen';
    const facade = options.facadeName ?? 'storage';
    const sourceCode = context.sourceCode;

    function report(api: RawApi, node: AnyNode, replacement: string | undefined, fixTo?: string): void {
      if (allowed.has(api)) return;
      const target = node as unknown as Rule.Node;
      if (replacement === undefined) {
        context.report({ node: target, messageId: 'noFacade', data: { api, ruleId: context.id } });
        return;
      }
      context.report({
        node: target,
        messageId: 'useFacade',
        data: { api, replacement, module: facadeModule },
        suggest: fixTo === undefined ? [] : [{ messageId: 'suggestFacade', data: { replacement: fixTo }, fix: (fixer) => fixer.replaceText(target, fixTo) }],
      });
    }

    function reportStore(name: string, node: AnyNode): void {
      const access = memberOf(node);
      const call = access && callOf(access.member);
      if (name === 'cookieStore') {
        const method = access && COOKIE_STORE_METHODS[access.property];
        report('cookieStore', call && method ? call : (access?.member ?? node), `${facade}.cookies${method ? `.${method}` : ''}`);
        return;
      }
      const area = name === 'localStorage' ? 'local' : 'session';
      const known = access && Object.hasOwn(WEB_STORAGE_METHODS, access.property) ? WEB_STORAGE_METHODS[access.property] : undefined;
      if (!known) {
        report(name as RawApi, access?.member ?? node, `${facade}.${area}`);
        return;
      }
      const replacement = `${facade}.${area}.${known.method}(${known.params})`;
      const args: AnyNode[] = call?.arguments ?? [];
      if (!call || args.length !== known.args || args.some((a) => a.type === 'SpreadElement')) {
        report(name as RawApi, call ?? access!.member, replacement);
        return;
      }
      const argText = args.map((a) => sourceCode.getText(a as unknown as Rule.Node)).join(', ');
      report(name as RawApi, call, replacement, `${facade}.${area}.${known.method}(${argText})`);
    }

    function reportMember(host: string, member: AnyNode): void {
      if (host === 'document') {
        const outer = unwrap(member);
        const parent = outer.parent;
        const written = (parent?.type === 'AssignmentExpression' && parent.left === outer) || (parent?.type === 'UpdateExpression' && parent.argument === outer);
        report('document.cookie', member, written ? `${facade}.cookies.set(name, value)` : `${facade}.cookies.get(name)`);
      } else if (host === 'indexedDB') {
        report('indexedDB.open', callOf(member) ?? member, `${facade}.openDatabase(name)`);
      } else {
        report('navigator.sendBeacon', callOf(member) ?? member, undefined);
      }
    }

    /** `node` is an expression that evaluates to the global `name`. */
    function visit(name: string, node: AnyNode): void {
      if (STORES.has(name)) {
        reportStore(name, node);
        return;
      }
      const isGlobalObject = GLOBAL_OBJECTS.has(name);
      if (!isGlobalObject && !Object.hasOwn(MEMBERS, name)) return;

      const access = memberOf(node);
      if (access) {
        if (isGlobalObject) visit(access.property, access.member);
        else if (access.property === MEMBERS[name]) reportMember(name, access.member);
        return;
      }
      // const { cookie } = document;  const { localStorage: store } = window;
      for (const property of destructuredFrom(node)) {
        const key = staticKey(property);
        if (key === undefined) continue;
        if (isGlobalObject) {
          if (STORES.has(key)) report(key as RawApi, property, `${facade}.${key === 'cookieStore' ? 'cookies' : key === 'localStorage' ? 'local' : 'session'}`);
        } else if (key === MEMBERS[name]) {
          reportMember(name, property);
        }
      }
    }

    return {
      Program(program) {
        const globalScope = sourceCode.getScope(program);
        const references = new Set<Scope.Reference>();
        // Declared globals (languageOptions.globals) are variables without definitions; undeclared ones are unresolved references.
        for (const name of TRACKED) {
          const variable = globalScope.set.get(name);
          if (variable && variable.defs.length === 0) for (const reference of variable.references) references.add(reference);
        }
        for (const reference of globalScope.through) {
          if (TRACKED.has(reference.identifier.name)) references.add(reference);
        }
        for (const reference of references) {
          const identifier = reference.identifier as unknown as AnyNode;
          // `typeof localStorage` in a type position touches nothing at runtime.
          if (identifier.parent?.type === 'TSTypeQuery') continue;
          visit(identifier.name, identifier);
        }
      },
    };
  },
};

/** The outermost expression that is still the same object as `node`, e.g. `(x as any)!`. */
function unwrap(node: AnyNode): AnyNode {
  let current = node;
  while (current.parent && TRANSPARENT.has(current.parent.type) && current.parent.expression === current) current = current.parent;
  return current;
}

/** The member access `node.property` that `node` is the object of, when the property name is statically known. */
function memberOf(node: AnyNode): { member: AnyNode; property: string } | undefined {
  const object = unwrap(node);
  const parent = object.parent;
  if (parent?.type !== 'MemberExpression' || parent.object !== object) return undefined;
  const property = parent.computed ? literalString(parent.property) : parent.property.type === 'Identifier' ? parent.property.name : undefined;
  return property === undefined ? undefined : { member: parent, property };
}

/** The call expression `member(...)`, when `member` is its callee. */
function callOf(member: AnyNode): AnyNode | undefined {
  const callee = unwrap(member);
  const parent = callee.parent;
  return parent?.type === 'CallExpression' && parent.callee === callee ? parent : undefined;
}

/** Properties of the object pattern that `node` is destructured into. */
function destructuredFrom(node: AnyNode): AnyNode[] {
  const value = unwrap(node);
  const parent = value.parent;
  const pattern = parent?.type === 'VariableDeclarator' && parent.init === value ? parent.id : parent?.type === 'AssignmentExpression' && parent.right === value ? parent.left : undefined;
  return pattern?.type === 'ObjectPattern' ? pattern.properties.filter((p: AnyNode) => p.type === 'Property') : [];
}

function staticKey(property: AnyNode): string | undefined {
  return property.computed ? literalString(property.key) : property.key.type === 'Identifier' ? property.key.name : literalString(property.key);
}

function literalString(node: AnyNode): string | undefined {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
  return undefined;
}

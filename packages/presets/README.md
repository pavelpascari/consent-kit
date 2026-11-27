# @consent-kit/presets

Provider presets for consent-kit registries. A preset is a versioned, documented declaration of one third-party tool: its processor entry and every artefact it is known to use (scripts, cookies, storage keys, endpoints, and the stylesheets, fonts and media files it loads), each with a link to the page of the vendor's own documentation that states it. A project adopts a preset in a few lines, choosing only the purpose and, if it wants, its own ids.

Presets are a convenience for writing the registry. They do not make a declaration true: a `draft` preset has not been checked against the live vendor at all, and a `verified` one was true on the day its fixture last ran. Run `consent-kit audit` against your own site either way.

## Catalogue

| Preset | Version | Status | Declares |
| --- | --- | --- | --- |
| `plausible` | 1.0.0 | **draft** | Plausible Analytics on plausible.io: the site's personalised script and the event endpoint. No cookies, no storage (as documented by the vendor; not yet observed in a browser). |
| `acme-analytics` | 1.0.0 | verified, synthetic | The fake analytics vendor of `examples/static-site`. Exists to prove the mechanism end to end and as the reference for writing a preset. Not a real service. |

## Adopting a preset

Add a `presets` list to `privacy.registry.yaml`:

```yaml
presets:
  - use: plausible          # preset id
    version: 1              # major version: the newest 1.x.y; or an exact "1.0.0"
    purpose: analytics      # one of YOUR purpose ids
    with:
      script: pa-XXXXX.js   # the preset's parameters
```

That entry expands into what you would otherwise have written by hand:

```yaml
processors:
  - id: plausible
    name: Plausible Analytics
    legalEntity: Plausible Insights OÜ
    country: EE
    dpaUrl: https://plausible.io/dpa
    privacyUrl: https://plausible.io/privacy
artefacts:
  - { id: plausible_script, kind: script, src: https://plausible.io/js/pa-XXXXX.js, processor: plausible, purposes: [analytics] }
  - { id: plausible_event, kind: endpoint, url: https://plausible.io/api/event, processor: plausible, purposes: [analytics] }
```

All fields of a `presets` entry:

| Field | Meaning |
| --- | --- |
| `use` | Preset id. |
| `version` | An integer selects the newest version of that major; a string selects one exact version. |
| `purpose` | Your purpose id, for a preset with one purpose slot. |
| `purposes` | `{ <slot>: <your purpose id> }`, for a preset with several slots. Every slot must be mapped. |
| `with` | Parameter values. A parameter without a default is required. |
| `ids` | Renames: `{ <default id>: <your id> }`, for the processor and for artefacts. A rename is not an override. |
| `exclude` | Default ids of artefacts you do not use. Recorded as an override. |
| `overrides` | `{ processor: { <field>: <value> }, artefacts: { <default id>: { <field>: <value> } } }`. Any field except `id` and `kind`; `null` removes an optional field. |

Expansion happens when the registry is loaded. Everything after that step (the compiler, the diff, the guard, the audit) receives a plain registry and does not know presets exist. Expanded entries come after the hand-written ones.

### Overrides

A project may change any field of what a preset declares, for example when it proxies Plausible through its own domain:

```yaml
presets:
  - use: plausible
    version: 1
    purpose: analytics
    with: { script: pa-XXXXX.js }
    overrides:
      artefacts:
        plausible_script: { src: /js/script.js }
        plausible_event: { url: /api/event }
```

Every override is recorded with the documented default and its source, and is shown, never hidden:

- `consent-kit check` prints the adopted presets and a list "Local overrides of preset defaults"; `check --json` carries both under `presets`. Overrides are information: they do not fail the check.
- `consent-kit audit` prints the same list at the end of its report, and the JSON report carries it under `presets`. This is the "local drift from the documented default".

An overridden value is validated exactly like a hand-written one.

### What is an error, what is a warning

Errors (the registry does not validate; rule codes are stable):

| Rule | When |
| --- | --- |
| `preset/unknown` | No such preset, or no such version. The message lists what exists. |
| `preset/purpose` | A slot is not mapped, the slot does not exist, the purpose is not declared, or both `purpose` and `purposes` are set. |
| `preset/parameter` | A parameter is missing, unknown, or has the wrong shape (e.g. an origin with a path). |
| `preset/id-collision` | An id the preset expands to is already used by a hand-written entry or by another preset. A preset declares its tool completely, so nothing is merged: remove the hand-written entry or rename under `ids`. |
| `preset/override` | `ids`, `exclude` or `overrides` names something the preset does not have, tries to change `id` or `kind`, or both excludes and overrides one artefact. |
| `preset/unresolved` | The registry uses presets but was validated without a catalogue (see API). |

Warnings (shown by `check`, never blocking):

| Code | When |
| --- | --- |
| `preset/basis-mismatch` | The slot is bound to a purpose whose lawful basis differs from the one the preset expects, e.g. a tag that stores an identifier bound to a `legitimate_interest` purpose. The basis is your decision; consent-kit never changes it for you. A slot only expects a basis when there is a clear reason (`plausible` expects none). |
| `preset/redundant-override` | An override equals the preset's own value. |
| `preset/missing-locale` | The preset has no text in one of your locales; the artefact gets no description until you supply one under `overrides`. |

### Upgrading, the lock file and re-consent

`privacy.lock.json` stores the expanded registry. Upgrading a preset therefore shows up in `consent-kit diff` as ordinary changes to ordinary artefacts, classified by the same material-change rule as a hand edit, and a material change needs the same purpose version bump. Replacing hand-written entries with a preset that declares the same thing is no change at all.

Preset versions follow semver, with one rule on top: **any change that would be material under the material-change rule is a major version**. Pinning `version: 1` therefore never brings a material change by itself; visitors are asked again only when you raise the major on purpose.

## API

```ts
import { parseRegistry, catalogue } from '@consent-kit/presets';

const result = parseRegistry(yamlText);          // schema's parseRegistry, bound to the built-in catalogue
if (result.ok) {
  result.registry;            // plain Registry, presets expanded
  result.presets?.applied;    // AppliedPreset[]: which preset and version each expanded entry came from
  result.presets?.overrides;  // OverrideRecord[]: every local deviation from a documented default
  result.presets?.warnings;   // PresetWarning[]
}
```

| Export | What it does |
| --- | --- |
| `catalogue` | Every version of every built-in preset (`PresetDefinition[]`). |
| `parseRegistry(yaml, { catalogue? })`, `validateRegistry(input, { catalogue? })` | Validate a registry, expanding presets. The `consent-kit` CLI, the `parseRegistry` it re-exports, and the audit use these. |
| `resolvePresets(source, catalogue)` | The pure expansion step: `{ ok: true, registry, applied, overrides, warnings }` or `{ ok: false, errors }`. Never throws. (Lives in `@consent-kit/schema`, re-exported here.) |
| `presetOrigin(applied, 'artefacts' \| 'processors', id)` | The preset use an entry came from, or `undefined` for a hand-written entry. |
| `adoptPreset(preset, { with?, locales? })` | "What the preset declares" as a minimal plain registry. |
| `checkPresetBump(previous, next)`, `checkCatalogueHistory(catalogue)` | Is the version step big enough for what changed? |
| `describePresets(report)` | The text lines `check` and the audit print. |

`@consent-kit/schema`'s own `parseRegistry` / `validateRegistry` accept `{ presets: catalogue }` and report `preset/unresolved` when a registry uses presets and none is given, so a tool that forgets about presets fails loudly instead of silently dropping a vendor.

### Traceability

The registry format is unchanged for expanded entries: no marker fields are added to processors or artefacts, so their meaning (and the policy hash) is exactly that of a hand-written entry. Provenance is a parallel structure, `applied`, one item per `presets` entry: the preset id and exact version, its status, the parameter values, the slot-to-purpose mapping, and the ids it wrote (`processor`, `artefacts`, each with its default id), plus the list of unverified facts.

## What a preset contains

See `src/catalogue/acme-analytics.ts` for a complete one. In short (`PresetDefinition`):

- `id`, `version` (semver), `status` (`draft` or `verified`), `docs`;
- `parameters`: values the project supplies, typed (`origin`, `host`, `string` with a pattern), used as `${name}` placeholders;
- `purposes`: named slots the project binds to its own purposes, each optionally with an `expectedBasis` and the reason for it;
- `processor`: the processor entry, with one sourced fact per field. It may carry `role` (`processor`, `independent_controller`, `joint_controller`) when the vendor's own documents state it; the Plausible preset leaves it out because the cited pages were not read for it, so the registry default (`processor`) applies and a project that knows better overrides it;
- `artefacts`: each artefact with `source`, `verified`, `checkedOn` and a `note`;
- `statements`: sourced claims that are not artefacts ("sets no cookies");
- `fixture`: how to load the tool on an empty page and which artefacts a page view must produce.

Not in this version: generated Consent Mode style adapters, and sharing one processor between several presets of the same vendor (two presets that declare the same processor id collide and must be renamed).

## Fixtures

A fixture is a small descriptor, not a script:

```ts
fixture: {
  with: { origin: 'http://127.0.0.1:4174' },                  // parameter values for the run
  head: '<script src="${origin}/analytics.js"></script>',     // goes into <head> of an otherwise empty page
  expect: ['acme_script', 'acme_id', 'acme_last_page', 'acme_collect'],
  lastRun: null,                                               // { date, against: 'live' | 'offline', result }
}
```

`runPresetFixture(preset, options)` in `@consent-kit/audit` serves that page from a throw-away local server, opens it in Chromium with the audit's own recorder, and compares what the browser did with `adoptPreset(preset)`:

- `missing`: expected artefacts that were not observed (the declaration may be stale);
- `undeclared`: anything else the tool did, with a ready-to-paste registry entry (a new cookie, storage key or origin);
- `attributeDrift`: declared cookies whose attributes differ (a longer lifetime).

The `acme-analytics` fixture runs offline in the test suite, against the example site's fake vendor server (`packages/audit/src/preset-fixture.browser.test.ts`), including the three failure cases. The `plausible` fixture has **never been run**.

The weekly job of the spec is not built. It would, for every non-synthetic preset in `catalogue`, call `runPresetFixture(preset, { against: 'live', with: <real account values> })`, and on a result that is not `ok` open a pull request against the preset from `undeclared[].registryEntry`, `missing` and `attributeDrift`. See CONTRIBUTING.md for what it still needs.

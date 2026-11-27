# Contributing a preset

A preset is one file in `src/catalogue/`, exporting a `PresetDefinition`, listed in `src/catalogue/index.ts`. `src/catalogue/acme-analytics.ts` is the reference: copy it.

## The sourcing rule

**Facts about a vendor come from the vendor's own published documentation, never from memory, a blog post, another consent tool's database or a language model.** This covers the legal entity, the country, the transfer mechanism, DPA and privacy links, script URLs, cookie names and lifetimes, storage keys and endpoints.

For every fact:

1. Open the vendor's page that states it. Put that URL in `source`. One URL per fact, the most specific page there is (the imprint for the legal entity, the cookie reference for a cookie).
2. If the page says what you are declaring, set `verified: true` and `checkedOn` to today's date. Put the quote, or what exactly the page says, in `note` when it is not obvious.
3. If you could not find the fact stated, or the page says something weaker than what you declare, set `verified: false` and say in `note` what is open. An honest `verified: false` is welcome; an unsourced `verified: true` gets the pull request rejected.
4. Do not declare what you cannot source at all. A preset that declares less is better than one that guesses: the audit of an adopting site will report whatever is missing, with a ready-to-paste entry.

In the pull request, list the URLs you opened. A reviewer opens each one.

`verified` on a fact means "a person read this on the cited page on that day". It does not mean anyone watched the tool do it; that is what the fixture and `status` are for.

Things that are not facts and need no source: the default ids, the parameter names, the purpose slot names, the summary.

### Lawful basis

A preset never sets a lawful basis. A purpose slot may declare `expectedBasis` with a `basisReason` when the artefacts in it leave little room, typically `consent` because the tool stores or reads an identifier on the device. A mismatch is a warning to the project, not an error. When the vendor documents that nothing is stored on the device, leave `expectedBasis` out; do not encode an opinion about legitimate interest.

## Draft to verified

Every new preset ships as `status: 'draft'`. `consent-kit check` flags a draft preset on every run of every project that adopts it.

A preset becomes `verified` when both hold:

1. every fact has `verified: true`;
2. its fixture ran green against the **live vendor**: `runPresetFixture(preset, { against: 'live', with: … })` from `@consent-kit/audit` returned `ok: true`, and `fixture.lastRun` records `{ date, against: 'live', result: 'pass' }`.

A catalogue test enforces this: a preset with `status: 'verified'` and an unverified fact or no live run fails the build. Moving to `verified` is a patch release of the preset (nothing a registry receives changes).

`synthetic: true` is only for vendors that do not exist (the example's Acme Analytics). Their sources are files in this repository, and their fixture runs offline in the test suite instead of live.

### Writing the fixture

- `head` is the vendor's own install snippet, as documented, with `${parameter}` placeholders. Cite where it came from in `fixture.note`.
- `with` holds values the run can use. If the tool needs a real account (a site id, a key), put a placeholder there and say so in `note`; the real value is passed at run time and never committed.
- `expect` lists the default ids a plain page view must produce. Artefacts that need an interaction stay out of `expect`.
- Run it locally before opening the pull request, and paste the result:

```ts
import { plausible } from '@consent-kit/presets';
import { runPresetFixture } from '@consent-kit/audit';

console.log(await runPresetFixture(plausible, { against: 'live', with: { script: 'pa-<your site>.js' } }));
```

## Versioning

Presets follow semver. `checkPresetBump(previous, next)` decides the smallest allowed step by expanding both versions into registries and diffing them with the same `diffRegistry` that classifies a project's own changes:

| Step | When |
| --- | --- |
| **major** | Any change the material-change rule classifies as `material` or `needs_review`: a new cookie, storage key, script or endpoint; a longer lifetime; a new origin; another legal entity or country; reworded visitor-facing text. Also anything that stops existing registries from resolving: a new required parameter, a removed parameter, a new or removed purpose slot, a removed or renamed default id. |
| **minor** | Any other change to what a registry ends up containing (for example a shorter cookie lifetime, or a text that changed only in case, spacing or punctuation). |
| **patch** | Nothing a registry receives changes: sources, notes, `verified` flags, `status`, the fixture, the summary. |

The reason for the major rule: a project pins a major (`version: 1`). Whatever it receives within that major must never, by itself, require asking its visitors again.

To release a new version, **add** a new definition and keep the old one in the catalogue. Old versions stay resolvable for projects pinned to an exact version, and the test `checkCatalogueHistory(catalogue)` compares every version with its predecessor and fails when a step is too small.

## Checklist

- [ ] One file in `src/catalogue/`, listed in `src/catalogue/index.ts` and in the README's catalogue table.
- [ ] `status: 'draft'`.
- [ ] Every processor field (except `id`, `name`) and every artefact has a `source` on the vendor's own site.
- [ ] `verified: true` only where you read it there; `checkedOn` set; everything else `verified: false` with a `note`.
- [ ] Visitor-facing descriptions in English and German.
- [ ] A fixture, and the output of a local run in the pull request (or a clear statement that it was not run, and why).
- [ ] `pnpm vitest run packages/presets` is green.
- [ ] The pull request lists the URLs you opened.

## What the scheduled live run still needs

The spec's weekly job is not implemented. Its core exists (`runPresetFixture`). Still needed:

- a runner script that loops over the non-synthetic presets in `catalogue` and calls `runPresetFixture(preset, { against: 'live', with })`;
- real vendor accounts and their values (for Plausible: a site and its personalised script file name), supplied as CI secrets;
- a public page for the fixture to run on if a vendor rejects events from `localhost` (the runner serves the page from `http://localhost:<port>`);
- turning a failed result into a pull request: `undeclared[].registryEntry` is already a paste-ready artefact, `attributeDrift` and `missing` name the entries to edit; the new definition goes through `checkPresetBump` to pick its version;
- writing `fixture.lastRun` back on a pass (a patch release), and the workflow file and schedule themselves.

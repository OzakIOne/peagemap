# Upstream

Vendored from [dmmulroy/anti-slop](https://github.com/dmmulroy/anti-slop), MIT licensed, copyright (c) 2026 Dillon Mulroy. See `LICENSE`.

Installed with that repository's `skills/install-anti-slop` script, which creates `tools/oxlint/anti-slop/` and maps upstream `src/` into it. Rule files keep their upstream names.

The base commit was not recorded at install. The tree now matches upstream `63dbb09` (2026-11-20) byte for byte, except `index.ts` and `shared/dictionary-types.ts`, both listed under Local changes.

[Rat Stack](https://github.com/joelhooks/rat-stack) vendors the same plugin and is not our source: it rewords diagnostics and adds rules of its own. Do not merge from it.

## Copied

`index.ts`, all 17 rules with their `.test.ts` siblings, and the 7 files under `shared/`.

## Not adopted

- `require-readable-spacing` is neither copied nor registered. It is a thin wrapper over eslint-stylistic's `padding-line-between-statements`, so it enforces blank-line padding between statements. `oxfmt` already owns formatting in this repository, and two tools owning it would disagree.
- Upstream `src/effect/` and `src/vendor/` are not copied. PeageMap does not use Effect, and `src/vendor/` exists only for the spacing rule above.

## Local changes

- `index.ts` omits the two lines that import and register `require-readable-spacing`.
- `shared/dictionary-types.ts` replaces a ternary returning `unsafeMembers[0]` with a destructured `firstUnsafeMember` and an early return, so the indexed access is narrowed before it is used.

## Registration

All in `.oxlintrc.json`: the `jsPlugins` entry, `tools/oxlint/anti-slop/**` under `ignorePatterns`, the 17 rules, and one override that disables `no-known-value-widening` for `scripts/**`. `.oxfmtrc.json` ignores the same path, so the vendored sources keep their upstream formatting.

`no-array-filter-map` and `no-reduce-accumulator-copy` were adopted after measuring them against this repository: both reported zero findings, so they cost nothing and guard the code from here on.

## Updating

Follow upstream `skills/install-anti-slop/references/update.md`: stage a pristine copy beside this one and merge the two against the base commit rather than overwriting the directory. Then run `pnpm test:rules` and `pnpm lint:check`, and record here what the update changed.

Because the tree tracks upstream almost exactly, `diff -r` against a fresh upstream `src/` is the expected base for that merge. Every file that differs should appear under Local changes above.

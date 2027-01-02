# HyllaHQ

PIM system in a pnpm workspace. See the [development guide](docs/development.md) for packages and
commands. Use `pnpm` for everything.

## Scope

- These instructions apply to the entire repository unless a deeper `AGENTS.md` overrides them.
- **AI agents must NEVER run `git commit` or `git push`** (or otherwise create commits or push to any remote),
  including when resolving merge conflicts or finishing a task. Leave all changes uncommitted for the user to review and
  publish.

## Feature map

- `feature-maps/hyllahq.md` is a human-readable inventory of the user-facing capabilities of HyllaHQ. Its format and
  status values are described in `feature-maps/README.md`. It lists capabilities, not implementation details or tests.
- **Always keep the feature map up to date.** When adding, substantially changing, removing, or deprecating a
  user-facing capability, update `feature-maps/hyllahq.md` in the same change. Give new capabilities a stable
  `@id:hh.…` identifier and never change an existing ID.

## Code style

- Prefer arrow functions over function declarations
- Use `??`, not `||`, for fallback values
- Never create barrel `index.ts` files; import from the specific file
- Never use the native HTML `<select>` in the UI; use `ChoiceSelect` (`web/src/channels/ChoiceSelect.tsx`) or `Select` from
  `@hyllahq/components/Select`. Some older pages still have one: replace it when you move or rework them, never copy it
- Tests are co-located with sources (`.test.ts`); tests that need a database are named `.db.test.ts` and run
  with `pnpm test:db` (`pnpm test` runs the unit tests only)

## Conventions

- API changes start with the contract in `packages/api-types`; afterwards run `pnpm openapi` to regenerate the
  checked-in `docs/openapi.json` (CI fails when it is out of date)
- Database access goes through a repository interface with SQLite and PostgreSQL
  implementations under `server/src/domain/<area>/db/`, covered by the contract tests (`pnpm test:db-contract`; PostgreSQL runs in CI, see "CI-only checks")
- Configuration is read from the environment only in `server/src/config.ts`
- Text that users read is translated: `t()` and `format()` from `web/src/i18n/i18n.ts` in the UI (never at module
  load), the catalogs in `server/src/i18n` for emails and notifications; see
  [Interface languages](docs/development.md#interface-languages)

## Before committing

`pnpm openapi && pnpm format && pnpm lint && pnpm test && pnpm test:db`

## CI-only checks

Keep local runs lean. CI runs the PostgreSQL tests (`pnpm test:db-contract`, `pnpm test:db` with
`TEST_DB_DRIVER=postgres`, `pnpm test:e2e:api`), so agents do not need to run them locally; the default
`pnpm test` and `pnpm test:db` run on SQLite. Likewise do not run the whole Playwright suite
(`pnpm test:e2e:ui`); run only the specs that cover what you changed.

**Do not test with PostgreSQL locally**, not even for new or changed PostgreSQL queries or migrations;
CI covers it. The one exception is debugging a failure CI reported; see
[PostgreSQL tests](docs/development.md#postgresql-tests).

## Git

- Simple, descriptive commit messages without `feat:`/`fix:` prefixes and without AI references (and see Scope: agents never commit)
- PR names start with `feat/`, `chore/` or `fix/`, followed by lower case text
- Keep PR descriptions to 1-5 sentences
- GitHub issues: use `gh`; epics are labelled `epic` and have `feature` sub-issues

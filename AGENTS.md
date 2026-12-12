# HyllaHQ

PIM system. pnpm workspace: `packages/api-types`, `packages/server`, `packages/components`,
`packages/web`.
See `README.md` for commands and architecture. Use `pnpm` for everything.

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
- Tests are co-located with sources (`.test.ts`); tests that need a database are named `.db.test.ts` and run
  with `pnpm test:db` (`pnpm test` runs the unit tests only)

## Conventions

- API changes start with the contract in `packages/api-types`; afterwards run `pnpm openapi` to regenerate the
  checked-in `docs/openapi.json` (CI fails when it is out of date)
- Database access goes through a repository interface with SQLite and PostgreSQL
  implementations under `server/src/domain/<area>/db/`, covered by the contract tests
- Configuration is read from the environment only in `server/src/config.ts`

## Before committing

`pnpm openapi && pnpm format && pnpm lint && pnpm test && pnpm test:db`

Run the database contract suite on both adapters when changing repository queries. Use the running
local PostgreSQL instance and a role with `CREATEDB`. The example assumes the local PostgreSQL role
matches your OS username.

```bash
TEST_DATABASE_URL="postgresql://$(id -un)@127.0.0.1:5432/postgres" pnpm test:db-contract
```

Append a contract test file name to run a focused check. See [Test with PostgreSQL](README.md#test-with-postgresql).

## Git

- Simple, descriptive commit messages without `feat:`/`fix:` prefixes and without AI references (and see Scope: agents never commit)
- PR names start with `feat/`, `chore/` or `fix/`, followed by lower case text
- Keep PR descriptions to 1-5 sentences
- GitHub issues: use `gh`; epics are labelled `epic` and have `feature` sub-issues

# HyllaHQ

PIM system. pnpm workspace: `packages/api-types`, `packages/server`, `packages/components`,
`packages/web`.
See `README.md` for commands and architecture. Use `pnpm` for everything.

## Code style

- Prefer arrow functions over function declarations
- Use `??`, not `||`, for fallback values
- Never create barrel `index.ts` files; import from the specific file
- Tests are co-located with sources (`.test.ts`)

## Conventions

- API changes start with the contract in `packages/api-types`
- Database access goes through a repository interface with SQLite and PostgreSQL
  implementations under `server/src/domain/<area>/db/`, covered by the contract tests
- Configuration is read from the environment only in `server/src/config.ts`

## Before committing

`pnpm format && pnpm lint && pnpm test`

## Git

- Simple, descriptive commit messages without `feat:`/`fix:` prefixes and without AI references
- PR names start with `feat/`, `chore/` or `fix/`, followed by lower case text
- Keep PR descriptions to 1-5 sentences
- GitHub issues: use `gh`; epics are labelled `epic` and have `feature` sub-issues

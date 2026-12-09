# Feature Maps

The feature map is a human-readable inventory of the user-facing capabilities of HyllaHQ. It complements the README and
`docs/`: the map describes what the product can do and the current state of each capability, while the documentation
explains how it works.

## Files

- `hyllahq.md` — HyllaHQ capabilities

## Format

Each capability is a Markdown list item. Indentation expresses hierarchy, and each item has a stable `hh.`-prefixed
identifier. A capability with no status annotation is assumed to be shipped; status annotations are only needed for
exceptions or uncertainty.

```md
- @id:hh.catalog
  HyllaHQ lets users browse and edit product records.

  - @id:hh.catalog.variants
    Users can model variants as a tree.
```

IDs are stable identifiers, not implementation names. Wording can be improved without changing an ID. Keep
descriptions short, user-oriented, and focused on capabilities rather than packages, APIs, or individual tests.

## Status values

- no status — implemented and available as a supported capability
- `partial` — available, but incomplete or narrower than the surrounding concept suggests
- `experimental` — implemented but explicitly provisional, optional, or not yet a mature workflow
- `planned` — explicitly identified as future product scope, but not currently shipped
- `deprecated` — retained for historical or compatibility reasons and no longer a current direction
- `needs-review` — temporary or explicit uncertainty that needs a later product/code review

When adding, substantially changing, removing, or deprecating a user-facing capability, update the map in the same
change. Do not add implementation-only details merely because a new package, endpoint, or internal abstraction was
introduced.

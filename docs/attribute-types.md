# Attribute types

An attribute type decides what a value looks like, how it is stored, searched, exported and edited.
The core types and the types of plugins are built on the same contract.

## The contract

A type has three parts. Only the first is required of every type.

### Shared definition

`AttributeTypeDefinition` in `packages/api-types/src/attributeTypes/definition.ts`. The server and
the web app both use it, so it must run in both. The core types are the files next to it.

| Member                                            | What it does                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `code`, `label`, `hint`                           | Identity, and what an admin sees when choosing a type                                                                                                                                                                                                                                              |
| `configSchema`                                    | A zod schema of the settings of an attribute of the type                                                                                                                                                                                                                                           |
| `configChangeProblem(current, next)`              | Why the settings cannot change like this without reinterpreting stored values                                                                                                                                                                                                                      |
| `validate(raw, config, context)`                  | The validator. Throws `AttributeValueError` (`fail`) for what is not a value of the type, and reports rules the settings may downgrade to a warning with `context.rule`                                                                                                                            |
| `normalise(value, config)`                        | The normaliser: the canonical JSON                                                                                                                                                                                                                                                                 |
| `number(value, config)`                           | The number to filter and sort on                                                                                                                                                                                                                                                                   |
| `searchEntries(value, number)`                    | What search and filters find the value by; strings, booleans, lists and numbers by default                                                                                                                                                                                                         |
| `toCell(value, config)`, `fromCell(cell, config)` | CSV export and import. `fromCell` throws `CellError`, and must read what `toCell` writes                                                                                                                                                                                                           |
| `display(value, config)`                          | Short text for lists of records, or null                                                                                                                                                                                                                                                           |
| `forChannel(value, channel)`                      | The value as a channel is sent it                                                                                                                                                                                                                                                                  |
| `filterTests`                                     | The tests filters offer beside being empty or not: `any_of`, `none_of`, `equals`, `not_equals`, `range`, and `contains`, `not_contains` on the text and `at_least`, `at_most` on the number of `searchEntries`. With `any_of` it is a facet with counted values, else with `range` one with limits |

The storage codec is `normalise` together with `number` and `searchEntries`: the canonical JSON is
what is stored and what the API returns, so there is no separate decoding step. A change to that
form needs a migration of the stored values.

### Server half

`ServerAttributeType` in `packages/server/src/domain/attributes/serverAttributeTypes.ts`, for what
needs the database. Both return a message for users, or nothing.

- `configProblem(db, workspaceId, config)`: whether the settings refer to things that exist
- `checkValue(db, workspaceId, value, config, previous)`: what `validate` cannot check

`entity_reference` is the core type that has one.

### Web half

`AttributeWidget` in `packages/web/src/attributeTypes/widget.ts`.

| Member                              | What it does                                                       |
| ----------------------------------- | ------------------------------------------------------------------ |
| `Input`                             | The input of one value                                             |
| `draftFrom`, `valueFrom`, `isEmpty` | Between a stored value and what the input holds                    |
| `settings`                          | The settings form, and whether unique and warn-only are offered    |
| `sample`                            | The preview in the attribute editor                                |
| `grid`                              | Editing as text in the grid; left out when the grid cannot edit it |

A type whose values are running text in the language of their locale implements `prose`, which
returns the plain text (or null). Quality criteria measure and spell-check that text; `text` and
`rich_text` implement it.

`custom.tsx` has what a plugin needs for the common case: `customDrafts` (the input edits the value
itself), `customSettings` (the settings component edits `draft.custom`) and `cellGrid` (grid editing
through the CSV cells).

## Plugins

A plugin provides types of its own next to attributes, groups, entity types, rules, connectors, AI providers
and spell checkers. How a plugin is built, installed and configured, how its codes are namespaced and what
happens when it is removed are described in [plugins](plugins.md).

## A type

`packages/plugin-example/src/definition.ts` is the type of the [example plugin](plugins.md), and
`packages/api-types/src/attributeTypes/fixtureType.ts` is one that the tests use:

```ts
export const carbonFootprintType = defineAttributeType({
  code: 'carbon_footprint', // registered as dpp.carbon_footprint
  label: 'Carbon footprint',
  hint: 'CO2e and method',
  configSchema: z.object({ max_kg: z.number().positive().optional() }),
  filterTests: ['range'],
  validate: (raw, { max_kg }, { rule }) => {
    const { kg, method } = (raw ?? {}) as Partial<Footprint>;
    if (typeof kg !== 'number' || !Number.isFinite(kg) || typeof method !== 'string') {
      return fail('Expected kg CO2e and a method');
    }
    if (max_kg !== undefined && kg > max_kg) rule(`Must be at most ${max_kg} kg`);
    return { kg, method };
  },
  normalise: ({ kg, method }) => ({ kg, method: method.trim().toUpperCase() }),
  number: value => (value as Footprint).kg
  // toCell, fromCell, display, searchEntries
});
```

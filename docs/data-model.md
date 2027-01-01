# Data model

Design for the product data model (epic #1), covering both the current model and planned
extensions.

The starting point is Arch Register (in the `diagram-craft` repository), which has a typed schema
and instance model with typed relations and version history, but no localization.

The central idea: **the schema is data, and every value is an addressed, sourced fact.**

## Overview

```text
Metamodel (configured by admins and plugins)
workspace
 ├── attribute_group ──< attribute_group_member >── attribute      #2 (membership: #3)
 ├── entity_type ──< family ──< family_group >── attribute_group   #3
 │                     └──< variant_definition                    #4
 ├── catalog (optional scope for channels, category trees and values)
 ├── channel, locale (with fallback chains)                        #5
 ├── category_tree ──< category (parent_id)                        #6
 │     └── channel >──< category_tree (role: navigation, classification)
 └── relation_type  (ends, attributes, rules)                      #7

Data
 entity (product, brand, material, ...; variants have a parent)    #4, #8
  ├──< value_candidate  (attribute, locale, catalog, channel, source)  #5, #10, #292
  ├──< external_identifier (system, id)                            #9
  ├──< entity_category >── category                                #6
  └──< entity_relation >── entity  (typed, directed, with data)    #7

change_set ──< value_change   (append-only history)                #20, #33
```

Every table below `workspace` carries `workspace_id`. Foreign keys between them are composite,
`(workspace_id, id)`, so a row cannot reference another workspace.

Everything is called an **entity**. Products are one entity type. Brands, materials, size charts and
certificates use the same tables, so a plugin can add a new kind of record without touching core
tables. (Earlier drafts called these records.)

[Catalogs and derived workspaces](#catalogs-and-derived-workspaces) extend this model for
deployments that share product data across channels or workspaces.

## Attributes (#2)

An attribute belongs to a workspace, not to a family, so it can be reused across families and
mapped per channel. All attributes live in one pool: `country_of_origin` means the same on a
product and a brand. Families decide where an attribute appears.

An attribute has a `code`, a `type`, type-specific `config` and a group.

- `code` and `type` never change. Renaming changes the `label`. To change a type, create a new
  attribute and move the values.
- Attributes are archived, not deleted. Options of a select are retired, not removed. Values that
  already use an archived attribute or retired option stay valid.
- Locale and channel flags (`localizable`, `scopable`) are declared per attribute (#5). Existing
  attributes became neither. A value can only be written at a locale or channel the attribute
  declares and that exists, and the flags cannot change once the attribute has values (changing
  them later is a guarded migration, #20).
- An ownership policy, `sources`, lists the sources that may write the attribute, highest
  precedence first (#10), or inherits the policy of its group (#12). See
  [Ownership](#ownership-10).

| Type               | Config                                                                                                                                     | Value                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `text`             | maximum length                                                                                                                             | string                                                                         |
| `rich_text`        |                                                                                                                                            | Markdown string                                                                |
| `number`           | decimal places, minimum, maximum                                                                                                           | number                                                                         |
| `measurement`      | unit family, default unit                                                                                                                  | `{ amount, unit }`                                                             |
| `select`           | options                                                                                                                                    | option code                                                                    |
| `multi_select`     | options                                                                                                                                    | list of option codes                                                           |
| `boolean`          |                                                                                                                                            | boolean                                                                        |
| `date`             |                                                                                                                                            | `YYYY-MM-DD`                                                                   |
| `price`            | allowed currencies                                                                                                                         | list of `{ amount, currency }`, one per currency; `amount` is a decimal string |
| `asset_reference`  |                                                                                                                                            | asset id, unchecked until assets exist (epic #58)                              |
| `table`            | typed columns (`text`, `integer`, `decimal`, `boolean`, `select`, `date`), each with a code, label, `required`, and for select the options | list of rows, each an object of column code to cell; empty cells are dropped   |
| `entity_reference` | allowed entity type codes, `multiple`                                                                                                      | an entity id, or a list of ids when `multiple`                                 |

Measurement values keep the unit that was entered. The amount in the family's base unit is stored
next to it for comparison and search.

Table columns can be added but not removed or changed in kind, as options can be retired but not
removed. A table is one value at one address, like `price`, so it is edited and resolved as a whole.

An entity reference points to an entity of one of the allowed types. Reference entities such as
brands and materials are ordinary entities of their own entity type, with their own families and
values; nothing in the schema is specific to them. The target must exist, belong to an allowed type
and not be archived, but a link that already exists stays valid when its target is archived. This
is checked in `setValue`, since `parseAttributeValue` has no database. Values keep no foreign key to
the target, so finding what links to an entity is not supported yet.

Each type is a unit with a validator, a normaliser, a storage codec, a UI widget and export
serialisers, so that core and plugin types are built the same way (#87). The contract, plugin types
(`<plugin>.<code>`) and namespacing are described in [attribute types](attribute-types.md) and [plugins](plugins.md).

### Attribute groups

Groups are global definitions that families reference. A family does not own them. "Care
instructions" or "SEO" is defined once and included by every family that needs it, so composition is
the only reuse mechanism and families never inherit from each other.

- An attribute may be in more than one group. The effective attribute set of a family is
  de-duplicated. Membership is the `attribute_group_member` table (#84 replaced the `group_id`
  column of #2 with it).
- What belongs to the family and not the group: which groups it includes, requirements per channel
  (the same group can be mandatory for apparel and optional for accessories), presentation overrides
  such as tab order, and which variant level owns each attribute.

### Scope

Attributes and groups get a `scope`. Everything stays in the same tables with globally unique
codes, so storage, API, resolution and exports ignore it. Only the admin UI and validation look at
it.

```ts
type Scope =
  | { kind: 'global' }
  | { kind: 'entity_type'; id: string } // only valid on families of that type
  | { kind: 'family'; id: string } // local to one family, for convenience
  | { kind: 'plugin'; id: string }; // owned by a plugin, visible globally
```

- Family scope is a filter plus a soft guard: another family may reference the item, with a warning
  offering to promote it. Entity type scope is a hard constraint, so a brand-only attribute never
  appears on a product family.
- Promote to a wider scope is one step. Demote only when nothing outside the target scope uses it.
- Codes stay globally unique. A convention such as `apparel.fit_note` helps readability, but does
  not replace uniqueness.
- Deleting the owner deletes its local items when nothing else uses them, otherwise promotes them.
  Scope never dangles.
- Global views default to global and plugin items, with a toggle for local ones. Search finds local
  items too, marked with their scope, so nobody duplicates what they could not see.
- A "loose" attribute on a family is a family-scoped attribute in a family-scoped group, created in
  one step. Families are always made of groups.
- Plugin items use a namespace prefix (`dpp.carbon_footprint`), so plugins cannot collide with each
  other or with user configuration. Only the plugin changes their contents.

Implemented (#3): `attribute` and `attribute_group` have `scope_kind` (default `global`) and
`scope_id`, in `013_families_requirements.*.sql`; a check ties `scope_id` to the kind.

- Entity type scope is refused when a group is added to another type's base groups or families, or
  when an attribute of another type is required. Family scope returns `warnings` on the entity type
  or family response, and on requirements, when another family uses the item.
- `POST .../promote` widens the scope in one step: a family item goes to its own entity type or to
  global, an entity type item to global. `POST .../demote` narrows it, and is refused while
  anything outside the target scope uses the item. Plugin scope is not set through the API.
- Lists hide local items by default. `include_local=true` shows them, and `q` searches code and
  label across all scopes. The admin UI shows the scope and can promote a group to global.
- Deleting a family promotes its local items to the entity type when another family uses them.
  Unused local groups are deleted and unused local attributes archived, as attributes are never
  deleted.

## Entity types and families (#3)

An **entity type** (`product`, `brand`, ...) defines a kind of record. It has **base groups** that
every family of the type includes and cannot opt out of.

A **family** answers what kind of thing an entity is and what that means for its data. It:

1. selects the attribute set, as base groups of the type plus its own groups
2. sets requirements per channel, which drive completeness
3. holds variant definitions (#4)
4. adds its groups after those of the type, and later overrides presentation (tabs) and which roles
   may edit which groups
5. is the anchor for mapping channel exports and supplier imports

Rules:

- Every entity has exactly one family. Every entity type has at least one, created as its default,
  so there is one code path for editing, completeness, validation, imports and exports.
- A family belongs to exactly one entity type.
- A family is not a category. Categories are for navigation, and an entity can be in many trees.
- Families cannot remove base attributes. Requirements combine: the entity type can require `name`
  everywhere, and a family can tighten that but never loosen it.
- Keep the base set small. The test: would an integration or core feature break without the
  attribute? If not, it belongs in a shared group families include by choice.
- System fields (`id`, `type`, `family`, `parent`, `status`, timestamps) are columns on the entity,
  not attributes.

Requirements (#3), in `013_families_requirements.*.sql` and `server/src/domain/requirements/`:

- `requirement(owner_kind, owner_id, channel, attribute_id)`, where the owner is an entity type or
  a family. A row means "required"; nothing means "optional", so a family cannot loosen what the
  type requires. The effective requirements of a family are the union of both, with the type's
  marked `inherited`. A family request that repeats an inherited one has it dropped.
- A requirement needs an existing channel and an attribute in the owner's attribute set: base
  groups for a type, base plus family groups for a family. `GET /families/{id}/effective` returns
  the de-duplicated attribute ids and the effective requirements, leaving out requirements whose
  attribute left the set.
- Requirements are the input to completeness (#17), which is not built yet.

Dormant values: `setValue` refuses an attribute outside the family of the entity. Changing the
family deletes nothing; values for attributes outside the new family are hidden from `readValues`
and the projection until the family changes back, or listed with `include_dormant=true` and
`dormant: true`. Values of base attributes go dormant only when the entity type or family hides the
attribute.

Group order (#628): `sort_order` in `entity_type_group` and `family_group` is the order in which records
show the groups, base groups first. It is written from the order of `base_group_ids` and `group_ids`.
`attribute_group.sort_order` is the order of the workspace, used where no entity type is concerned.

Hidden attributes (#629), in `entity_type_hidden_attribute`: an entity type can leave out attributes
of its base groups. They are left out of the attribute set of every family of the type, whichever
group they come from, so their values are dormant until they are shown again. An attribute that is
required, is the title attribute or primary identifier, or is in variant levels cannot be hidden.

A family can also leave out attributes of the base groups or its own groups (#632), in
`family_hidden_attribute`. The type and the family hide independently: an attribute is left out when
either does. A family cannot hide what its type or itself requires, the title attribute, the primary
identifier or what its own variant levels use, and the type cannot start to use in one of those ways
what a family hides.

Deleting an entity (`deleteEntity`) removes its candidate and resolved values, external identifiers,
category links and relations (either end) in one transaction. Change history is kept. It throws
`foreign` while the entity has children, so a variant tree is deleted from the bottom up.

Implementation (#84), in `005_entities.*.sql`:

- Tables: `entity_type`, `family`, `entity_type_group` (base groups), `family_group` and `entity`.
  Plugin types have a `plugin` code and their `code` is `<plugin>.<code>`; user-created types
  cannot use a dot.
- The database enforces the rules with composite keys: a family belongs to one type, an entity's
  family and parent are of the entity's own type, and a partial unique index allows exactly one
  default family per type. `status` is `draft`, `active` or `archived`.
- The default family (`default`, named after the type) is created with the type and cannot be
  deleted. A family cannot be deleted while entities belong to it, and a group used as a base or
  family group cannot be deleted.
- Plugins declare entity types, attribute groups and attributes in their manifest, and the server
  creates the missing ones at startup (see [plugins](plugins.md)). What a
  plugin added cannot be edited through the API, including everything set on its entity types and their
  families.
- A variant omits `family_id` to share its parent's family.
- Changing the family is allowed. Values for attributes outside the new family stay as dormant
  candidates and are not deleted, so the change can be undone. Base attribute values stay
  active, unless the entity type or the new family hides the attribute.

## Values (#5, #10)

The atomic unit is a **value candidate**: one row per source, not one effective value.

```text
value_candidate
  workspace_id, entity_id, attribute_id
  locale    ''  when not localised
  catalog   ''  when not for one catalog
  channel   ''  when not channel specific; never set together with catalog
  source    'ui', 'erp', 'supplier:acme', 'ai:enrich', 'rule:<id>'
  state     active | proposed | rejected
  value     JSON, shaped by the attribute type
  number    base-unit amount or number, for filtering
  provenance (actor, API token, job, raw reference), updated_at
  reviewed_by, reviewed_at, reviewed_over   see below
  primary key (workspace_id, entity_id, attribute_id, locale, catalog, channel, source)
```

The resolved value is computed from the attribute's ownership policy. That gives:

- upstream ownership ("dimensions come from ERP and are read-only here")
- standalone mode, where the UI is the only source, with no separate code path
- visible conflicts when ERP changes something that someone overrode by hand
- AI enrichment and supplier data arriving as `proposed` candidates that a person accepts
- computed attributes as candidates with source `rule:<id>`, going through the same precedence

[Plugins](plugins.md) write through these sources: their rules as `rule:<plugin>.<code>` in the
transaction of the write that ran them, their connectors as `import:<plugin>.<code>` in a job, and
their AI providers as proposed candidates of `ai:<plugin>.<code>`.

A rule of an administrator can propose instead (`output: 'propose'`, `133_rule_proposals.*.sql`):

- A write marks the record and its variants in `rule_proposal_stale`, when the workspace has such a rule.
  The job server takes the marks (`ruleProposalEvaluator.ts`), so a save of several values gives one
  proposal. Saving the rule does the same for all of its records in the `rules.apply` job. For a nightly or
  manual rule only that job proposes, when the rule runs; no records are marked for it.
- `rehearseRule.ts` runs the rule on the record, its ancestors first, and rolls it back. What it
  would change of what the record shows becomes a change request with `rule_code` and no author. A
  partial unique index allows one pending request for each record and rule.
- A changed proposal withdraws the request and makes a new one, so nobody approves something else than
  they were shown.
- `change_request_item.inputs_hash` is a digest of what the rule had read. A value whose last decision
  was a rejection is not proposed again while both the value and the digest are the same.
- Approving writes `rule:<code>` with the approver as `actor`, sets aside the values that would still
  be shown instead, and runs the rules that read it.

This replaces the earlier plan of one effective value per key with `source` as an open question.
Rows are one per value, where Arch Register keeps one JSON blob per entity, because provenance
(#11), ownership (#10), permissions by locale (#19), completeness (#17) and filtering (#25) all
work on single values. The cost is more rows and joins when reading a whole entity.

A variant's own value over an inherited one can be confirmed as meant (`123_override_review.*.sql`,
`overrideReview.ts`). `reviewed_over` is the value it replaced then. Writing another value drops the
mark. A change above is not written to the variants: the mark counts only while what the record would
inherit equals `reviewed_over`, so it also counts again if that change is undone.

`''` instead of `NULL` keeps the primary key unique in both SQLite and PostgreSQL.

Implementation (#85), in `006_values.*.sql` and `server/src/domain/values/`:

- `value_candidate`, `change_set`, `change_counter` and `value_change` as described here. The
  projection is the table `entity_resolved` (entity id and JSON) rather than a column on `entity`,
  so entity rows stay free of derived data.
- `setValue`, `removeValue` and `setValueState` in `valueService.ts` write the candidate, the change
  set and the projection of the entity and its descendants in one transaction. `rebuildProjection`
  and `rebuildAllProjections` recreate the projection from the candidates.
- `resolveValue` ranks the candidates at an address by the attribute's ownership policy, then by
  source name. Only `active` candidates resolve.

Implementation (#5), in `007_locales_channels.*.sql`, `server/src/domain/locales/` and
`server/src/domain/values/valuesOrpc.ts`:

- Names of the model (#631). `entity_type`, `family`, `attribute_group` and `attribute` have a `label` in the
  _model language_ of the workspace, the locale with `is_model_language`, and their translations into the other
  locales in `labels`, a JSON object by locale. The first locale of a workspace becomes the model language; it
  cannot be switched off, or deleted while there are others. Choosing another one swaps the texts, and an item
  without a translation keeps its text. Responses that name one of the four use the language of the signed in
  user (`labelFor` in `api-types/src/modelLabels.ts`), while calls with an API token always get the `label`.
  Text that is stored, such as the title of a task, is in the model language.
- `locale` (each with one fallback locale), `channel` and `channel_locale`, per workspace. The
  fallback chain is followed from the locale table; `value_candidate` keeps `''` and has no foreign
  key to them, so the service checks that a locale or channel exists.
- The API addresses a value as `/entities/{id}/values/{attribute}/{locale}/{catalog}/{channel}`,
  where `*` means not scoped by it. It is never `null` and never left out. Storage maps `*` to `''`.

Implementation (#292), in `095_catalog_values.*.sql` and `server/src/domain/values/valueScope.ts`:

- A value is shared, for one catalog or for one channel, never for both. `scopable` allows both
  kinds of scope; there is no separate flag for catalogs.
- Code that compares addresses uses the helpers of `valueScope.ts`. Testing only for an empty
  `channel` would take a catalog's value for the shared one.
- Moving a channel to another catalog rebuilds the projections, as what the channel shows changes.
- Rule targets and inputs, requirements and quality criteria have no catalog scope.

### Ownership (#10)

`attribute.sources` (`031_attribute_sources.*.sql`) is an ordered list of source patterns:

- an exact source: `ui`, `import`, `import:erp`, `rule:<id>`
- every source with a prefix: `import:*`, `rule:*`
- any source: `*`

A source's rank is the position of the first pattern it matches, and lower wins. The first entry
owns the attribute. When the owner is not `ui`, the record editor shows the attribute read-only. The
default, `['ui', 'rule:*', '*']`, is the ranking that applied before policies existed, so a
standalone workspace is the same as one where the UI owns everything.

- `setValue` and `markCurrent` refuse a source the policy does not list (`OwnershipError`). The
  API answers 403, and an import reports `source_not_allowed` on the record while the rest of the row
  applies.
- Removing a source's own value is always allowed, so a hand edit can be taken back.
- A restore and the axis values of a new variant write whatever the policy says.
- Candidates of a source the policy does not list are kept but do not resolve.
- Changing the policy rebuilds the projection of every entity that holds or inherits a value of the
  attribute.
- A resolved value carries `conflicts`: other sources at the winning address with a different
  value. A hand edit over an import value therefore stays visible as a conflict in the record
  editor.

### Conflict review (#14)

`value_conflict` records an upstream change that hit a value set by hand, so it can be reviewed.

- An upstream source is any source but `ui`, `rule:*` and `ai:*` (an [accepted AI
suggestion](ai.md) is a person's decision). When one writes an active value that
  differs from its previous one, and an active `ui` candidate at the same address (entity,
  attribute, locale, channel) holds a different value, a conflict is opened in the same
  transaction. A hand edit over an upstream value opens none: that is a choice, not a collision.
- There is at most one open conflict per address and upstream source (a partial unique index).
  A further upstream change updates it, and so does a hand edit that still differs. One that no
  longer holds, because the values agree or either candidate is removed or set aside, is closed
  as `superseded`.
- Precedence is unchanged: an owning upstream source still shows at once, but the conflict is
  raised all the same.
- Resolving: `accept` rejects the `ui` candidate, `reject` rejects the upstream one, `dismiss`
  changes no value. Each is recorded in history and audit: a dismissal as a `conflict` history
  change holding both values, which makes no change-feed event and which a restore leaves alone.
  A rejected upstream value stays rejected when the source sends the same value again; a different
  one activates it and raises a new conflict.
- A resolved value lists `conflict_id` on each entry of `conflicts` that has an open conflict.

### Precedence per group (#12)

`attribute_group.sources` (`033_source_precedence.*.sql`) is a policy that the group's attributes
inherit when they have none of their own. An attribute's own policy is stored as the JSON literal
`null` when it inherits. The column stays `NOT NULL`, so SQLite needs no table rebuild. The
migration converts attributes that held the default to `null`, because before #12 the default meant
that no policy had been chosen.

- The policy that applies is the attribute's own, otherwise that of its group that sets one,
  otherwise `DEFAULT_SOURCES` (`effectivePolicy`, `server/src/domain/attributes/attributePolicy.ts`).
- An attribute that inherits may be in only one group that sets a policy. Saving an attribute, its
  groups or a group's policy that would break this rule is refused, so which policy applies never
  depends on group order.
- The API returns the policy that applies as `sources`, the attribute's own policy as
  `own_sources` and where it is set as `sources_from`. Writes, imports and resolution use the
  policy that applies.
- Changing a group's policy, or deleting the group, rebuilds the projection of the members whose
  policy changed.
- Each resolved value carries `precedence`: the policy, where it is set, and every candidate
  resolution looked at, in order. That is each entity of the chain up to the one holding the value,
  and on it each address up to the one that won. Each candidate has its rank, the policy entry it
  matched and an outcome: `won`, `lower_precedence`, `same_rank_by_name`, `not_allowed` or
  `not_active`. Resolution never deletes candidates, so the ones that lost stay listed and stored.

### Resolution

One well-tested function, which API, completeness and exports all go through. A read at (locale L,
channel C in catalog K) tries, in order:

1. for L, then each locale in its fallback chain (`sv-FI` → `sv-SE` → `en`): the value for C, then
   for K, then the shared one
2. what is not localised, in the same order: for C, for K, shared
3. the same again on the parent entity, up the variant tree

A channel without a catalog skips K. A read for a catalog alone skips C.

At each step the candidates for the key are resolved by the attribute's ownership policy. Nothing
inherited or fallen back to is ever copied into rows.

Prototype this first, with tricky cases: an ERP value overridden by hand, locale fallback combined
with a channel override, and a size inheriting from its colour parent. If it stays simple, the rest
of the model will too.

### Outdated translations (#37)

A localised value written from another locale records `source_locale` and `source_sequence`, the
latest change sequence of that source at the time. The source locale defaults to the fallback of
the locale. A translation is outdated when the source address, on the entity or an ancestor, has a
newer change. Saving the translation, or confirming it with `mark-current`, takes the current source
sequence. `entities.search` filters on `outdated_locale`, matching a record when it or a variant
below it has an outdated translation. The filter reads `outdated_translation`, which is derived:
each rebuild of a record's projection rewrites its rows, and so does `mark-current`, so a write path
that records value changes must rebuild the records that inherit them afterwards.

### Glossary and translation memory (#188)

`glossary_term` holds terms per target locale, written in its source language. A term with no
translation is not translated; a locale of `''` stands for every language and allows only such terms.

`translation_memory` keeps the latest translation of each value (record, attribute, locale,
catalog and channel) with the source text at the recorded `source_sequence`. It is written in the transaction
that writes the translation or confirms it with `mark-current`, so merges and attribute migrations
that copy candidates add nothing. It has no foreign key to the record or attribute, so it outlives
them; deleting a locale removes its rows. Candidates are found with a trigram index (FTS5 or
`pg_trgm`) and scored by edit distance; suggestions are limited to values the reader can read.
Translations from before the table are added by the `translations.backfill-memory` job.

### Search index (#25)

`search_value` (`049_search_index.*.sql`) has one row per value a record holds itself and that
wins at its address: `attribute_id`, `locale`, `catalog`, `channel`, the root of the record's variant tree,
and the value as an exact key, searchable text or number. A multi-select has a row per option.
Rich text is searched without its markup; the server indexes values from before that when it starts
(`146_rich_text_search.*.sql` clears their text, which marks them).
Every value has at least one row, so that a search can tell whether there is one
(`131_search_value_presence.*.sql`): prices, tables and asset references, which cannot be compared, have
one without a key, text or number, and an empty value has the key `''`, which also hides what a variant would
inherit.

It is derived like `entity_resolved` and rewritten with it, in the same transaction. Nothing
inherited or fallen back to is stored, so a row never shows a value from another locale: a search
lists roots and matches anything in the tree, which covers inheritance. Values of attributes
outside the family stay indexed and are left out when searching, so a change of family or group
membership needs no rebuild. Text is indexed by trigrams (FTS5 on SQLite, `pg_trgm` on
PostgreSQL). The API takes no search shorter than three characters, which trigrams cannot answer;
only a view saved before that rule may still hold one, and watching it reads every row.

### Record filters (#650)

Everything that selects records does so with a record filter: `match` (`all` or `any`) and
`conditions` (`api-types/src/recordFilter.ts`; the [API](api.md#record-filters) has the format). Saved views,
smart categories, catalogs, releases, delivery targets and workspace publications store it as JSON.

- **One engine.** `searchFilterOf` looks up what a filter refers to, and the entities repository compiles
  each condition by itself and joins them. Record type, level, ids and what the user may read stay
  outside, whichever way conditions are joined. What each test says of a value is listed in
  `server/src/domain/filters/conditionCases.ts`, which the tests run on both databases.
- **Negatives** are the complement of the positive condition, among records where the user can read the
  attribute.
- **Deleted references** never let more records in. `filterProblems` finds them; smart categories and catalogs
  are then left as they are, and jobs fail with `broken_criteria`.
- **Older filters** were flat search parameters. `convertStoredFilters` rewrites them when the server starts,
  with the function the API uses for the deprecated form, so they select the same records. It does not
  touch `updated_at` or the watches of a view. A server from before this cannot read the result.

## Rules

A rule has one or more actions that each write one attribute, all as the source `rule:<code>`, so the ownership policy and resolution
decide what shows, and provenance names the rule. Rules an administrator defines (`derivation_rule`)
and rules of plugins run as the same units: one per action and target address, ordered so that each follows
those it reads (`server/src/domain/rules`). Saving refuses two rules writing one address for the
same records, unless their conditions exclude each other, and cycles.

- **Actions.** The actions of a rule share its conditions, locales, channels and `mode`, and are kept as a list
  in its definition. Each writes another attribute. One can read what those before it write; reading what a
  later one writes is refused. Clashes and cycles are found per action. An action that can no longer be applied, or
  fails on a record, leaves the others running: its reason is on the action, and `problem` of the rule is only set
  when nothing of it can be applied. A rule is not saved while an action has a problem.
- **Status.** Only an `active` rule runs and counts when another is checked for clashes and cycles. A `draft` can be
  unfinished: `draft` holds all of it, and `definition` only what is finished, so whatever reads rules can read it. It
  is activated by saving the whole rule, and does not become a draft again. A `paused` rule leaves its values as they
  are, as candidates of its source that other sources and rules see as any other; resuming checks it again and
  runs it on every record. There are no unpublished changes to an active rule: saving takes effect. The deprecated
  `enabled: false` pauses an active rule and removes its values, as turning a rule off did before.
- **When they run.** In the transaction and change set of a write to an input, on the record and
  the variants that inherit from it; and when a record is created, merged, moved or changes family.
  Writes of rules start no runs of their own: the run that made them goes on.
- **Nightly and manual rules** (`runs` in the definition; `on_change` when it is not stored) are left out of the
  above, and saving or resuming them queues nothing. They run on all records in the `rules.apply` job, which
  `POST /rules/{id}/run` queues for any active rule that writes. `rules.run-nightly` starts the nightly ones at
  01:00 UTC: it puts them in the order they read each other, and each run queues the next when it ends or
  fails for good, so a rule sees what those before it wrote that night. Cancelling one of these runs leaves out
  the rest of the workspace until the next night, as does a job server that is lost on the last attempt. A
  rule of which nothing can be applied is passed over, as running it would only take back its values.
- **Between those runs** values stay as they are, also on records that no longer match. Rules on change read
  them as any other value, and run when a run changes them. Where two rules share an address because their
  conditions exclude each other, the value that is out of date can be shown over that of the other, as they rank the
  same and the name decides. The exception is `fill_empty` and `fill_once`: once another source has a value at
  the address, that of the rule is removed in the same write, as it would otherwise hide an import that ranks
  lower. Proposed rules do not give way until they run.
- **Fill empty.** The default policy ranks rules above imports, so a default cannot rely on
  precedence. It is written only while no other source has a value at exactly that address, on the
  record or an ancestor, and is removed when one does.
- **What a rule may overwrite** is its `mode`. `fill_empty` is as above and updates what the rule wrote.
  `fill_once` fills in the same places, but then leaves its value when inputs or conditions change; it still
  gives way to another source, and goes with the rule. `overwrite` writes like `keep_in_sync` and then sets the
  values that rank above its own at that address to `rejected`, as an accepted AI suggestion does, so precedence
  stays the only answer to which value shows (`values/outranking.ts`). Its own value is written first, so one that
  is refused sets nothing aside. A change to only the target does not run it, so a hand edit or a value restored
  from history stays until an input changes, the rule is saved, or the record is created, merged, moved or changes
  family. When its value is taken back, what it set aside is not put back. Saving, trying or deleting such a rule
  needs `members.manage`. `keep_in_sync` leaves to precedence what shows; the editor offers it only on rules that have it.
- **Conditions.** A rule an administrator defines holds a record filter (`record_filter`) with
  conditions on attributes and families only, of which all or any must hold. Categories, completeness,
  readiness and signals are left out as they can depend on what rules write, and status as changing it
  runs no rules. Conditions are judged in memory when a record is written (`ruleConditions.ts`) and say
  what a search says, which the cases in `filters/conditionCases.ts` check for both. They are read like
  the inputs of a template, at the locale and channel written, so they cannot name either, and an
  attribute outside the family counts as empty. Rules can also compare asset references and texts over
  256 characters, which a search cannot look up. A write that makes a record stop matching takes back
  what the rule wrote, so another source shows again; one that makes it match writes the value. A
  variant that does not match gets no value of its own, but still inherits what its parent shows. A rule
  whose condition names an attribute or family that is gone does not run, and its `problem` says why.
- **Exclusive rules.** Two rules may write one address when it can be shown that their conditions cannot
  both hold: every way to meet the one contradicts every way to meet the other, in two conditions on the
  same attribute or on the family. What cannot be shown is refused, such as two options of a
  multi-select, which a record can have both of. What one of them wrote does not count as another source
  for the other, so the order they run in does not matter.
- **Older rules** had `family_ids` and `conditions` with an `operator`, and one `target` and `action` in place of
  `actions`. They are read in either form, and `convertStoredFilters` rewrites them when the server starts. `equals`
  keeps its meaning, but for a reference to several records, whose order no longer counts. A server from before this
  cannot read the result.
- **Templates.** Rules and the templated fields of channels share one syntax (`channelTemplate.ts` in
  `api-types`, documented in [Channel transformations](channels.md#channel-transformations)). Everything beyond
  attribute codes is written inside `{ }`, where it used to be refused, so older templates keep their meaning.
  A rule reads the whole attribute as its input, so a change to any row runs it. Outside `[ ]`, a missing item
  means that the rule writes nothing. Set `limit` on a rule action or `channel_template.result_limit` on a
  channel template. For rich text, the limit counts the text without markup.
- **Tables.** A `map` action looks the value of another attribute up in its `pairs` (`ruleMap.ts` in `api-types`, which
  the editor uses too). It reads that attribute as a copy does. Texts are compared without regard to case and outer
  spaces, unlike `equals` in a condition; two pairs that are then the same are refused. A multi-select is looked up
  option by option, and can only write a multi-select. A value without a pair is reported as `no_pair`, unless there
  is an `otherwise`; the rest of a multi-select is still written. An empty value is not looked up, so `otherwise` is
  not written for it. References are left out, as record ids mean nothing in another workspace.
- **Defaults per locale.** A `default` has a `value`, or `values` by locale for a localizable attribute. A locale of the
  rule without one has no unit: nothing is written there, what was is taken back, and another rule may write it.
- **Locales and channels.** A rule names the locales and channels it runs for, one unit for each combination
  that the attribute of an action varies by; an attribute that varies by neither is written once. Conditions and inputs are read there, and so is a copy unless its `from` names a `locale`
  or `channel` of its own. A plain list is stored, so ones added later are not included.
- **Catalogs.** A rule with only `default` actions can have `catalogs`, with `channels: ['*']`. It then has a unit for each
  catalog and locale, which writes an ordinary catalog value, so resolution, exports and completeness need to know
  nothing of it: a channel's own value comes before it, the shared value after it. An attribute that is not `scopable` is
  refused, as its value would be the shared one. `catalogs` is only stored when there are any; a client that leaves
  it out of an update keeps them as long as the rule could still have them. Resolution goes record by record, so a
  variant with a shared value of its own shows that rather than the default on its product.
- **In and out of a catalog.** The units hold for the records in the catalog, by effective membership with variant
  settings and rollup. What changes membership runs them on the whole variant tree in the same transaction. When
  the conditions of a catalog move more than 50 records at once, `rules.apply` is queued for its rules instead.
- **Catalog defaults and conditions.** Conditions of catalogs, smart categories and channels depend on the catalogs whose defaults
  they can see (`filters/criteriaGraph.ts`): through the attribute written, completeness for a channel of the
  catalog, or a text search. A default or a condition that closes a circle is refused, since records would enter and
  leave without end.
- **No fallbacks.** Copies and templates read the exact locale and channel, so a fallback is not
  written down as a value of its own.
- **Prices.** A calculation writes a price in the one currency named on the rule. Currencies of
  different sources are not merged: the value of the source that wins is shown whole, so a rule
  that ranks above an import hides the import's prices in every currency.
- **Existing records.** Saving an active rule queues `rules.apply`, which also takes back
  values at addresses the rule no longer writes. The job goes by the status of the rule when it runs. For one that is
  not active it withdraws the open proposals, and takes the values back only when its payload says `remove`, as
  after deleting the rule or removing the values of a paused one. A job queued before a rule was paused thus
  leaves its values alone.
- **Last run.** The rule keeps when `rules.apply` last ran it and with how many failed records, as runs are purged. The
  errors themselves are those of the run (`job_record_error`) and go with it. Following a change to one record is not a run.
- **Dry run.** A preview writes the rule, runs it and rolls back (`ruleTrial.ts`), so it says what a real
  run would do. Totals (`rules/preview/totals`) are not a job: each request tries records for about two seconds,
  a few variant trees per transaction, and returns where to go on, so the caller adds up the answers and stops
  by not asking again. Values that depend on something the user cannot read are left out and reported as
  `restricted`. Archived records are not counted, though saving updates them, and two records in different
  transactions that would get the same value of a unique attribute both count as set.
- **Checks.** A rule whose definition has a `check` (a `requirement`, a `severity` and a `message`) writes nothing: it
  has no actions, so it has no units, and saving it marks readiness stale instead of queueing `rules.apply`
  (`ruleChecks.ts`). What fails is judged when it is asked for: in readiness, the validation of a
  record, and the shaping of an export (`failed_checks`), where a blocking check has deliveries reject the record and
  releases leave it out. Only the validation report of a channel goes by what was stored
  (`readiness_issue`) when the product was last evaluated. The fast path drops the mark, so updates of price and stock still go out. Unlike a rule
  that writes, a check reads what the channel is sent, with fallback locales, on the records it is sent at its
  syndication level. `channels` is always a list of them, and `locales` is `['*']` exactly when nothing it reads is
  localizable. A check that names an attribute or family that is gone is not judged, and its `problem` says why.
  Blocking goes by all values; a user who cannot read all that a check reads is not told that it fails. An activated
  rule does not change between writing and checking, as its values would be left behind. Its preview is read-only
  (`ruleCheckPreview.ts`), and counts a record as live when a delivery target of a channel it fails for has it listed.
- **Permissions.** Rules write as the system, whatever the editor who triggered them may see.

## Variants (#4)

A variant is an entity of the same type and family as its parent, linked by `parent_id`. There is no
separate variant table. A model, a colour level and a size level are ordinary entities.

```text
variant_definition  family, code, levels: [{ axes: [attribute], attributes: [attribute] }, ...]
```

- A family can have several definitions (colour and size for jackets, size only for socks, none for
  accessories). The root entity picks one when created. No definition means a root without children,
  with no special case.
- Each attribute is owned by exactly one level. It is edited there, and below it only when the
  attribute is overridable (see below). Everything not listed belongs to the root. The entity type's base group says an attribute exists, and the variant definition says
  at which level.
- Axes are attributes, usually selects, set once and normally neither localised nor scoped. Sibling
  axis combinations are unique.
- Children take the family from the root. Changing the family is an operation on the whole tree.
- Overrides are off by default. An attribute with the `overridable` flag may be given its own value
  on any variant below the owning level. The nearest value wins, so an override applies to the
  variant and everything below it, except variants below that hold an override of their own. Axes
  are never overridable.
- Moving a variant to another parent is allowed. Its own values, overrides included, move with it
  and inherited values change.
- Changing the variant definition of an existing tree is an explicit, previewable migration, not a
  silent edit.
- Completeness is calculated on leaves with resolved values, so a missing model description makes
  every size incomplete. Channels declare which level they syndicate, and exports flatten to that
  level. Roll-ups ("80% across 24 variants") are aggregates for the UI.
- ERP usually knows only the leaves, so import needs a grouping step (rules such as a shared style
  number, or a manual queue). That belongs to the import framework, not the model.

Implemented: a `variant_definition` belongs to a family, and `variant_level_attribute` lists, per
level, its axes and attributes. An attribute is in at most one level of a definition (a database
key), and every attribute not listed belongs to the root. The root entity names its definition in
`variant_definition_id`, and variants copy it from their parent. A level is a depth: level 1 is the
children of the root, level 2 their children.

- `entities.tree` returns the tree a record belongs to, root first, with the level, status, title
  and axis values of each record, so a UI needs one call rather than one per level. The web app
  builds its Variants tab from it: a tree, and for a definition of two levels with one select axis
  each, a matrix of the combinations that exist and the ones that are missing.
- Creating a variant needs the axis values of its level. They are stored as ordinary values on the
  variant, and as a canonical `axis_key` that is unique among siblings (a partial unique index).
- Writing a value is refused unless the attribute is owned by the level of the entity, or is
  overridable and owned by a level above it. Axis values cannot be edited after creation or
  overridden. Removing a value is not restricted, so misplaced values can be cleaned up, and
  removing an override makes the variant inherit again. Entities without a definition are not
  restricted.
- Resolution is unchanged and walks the parent chain. `overridden` in the value responses tells that
  the entity holds a value over one set on an ancestor. `overridable` cannot be turned off while a
  variant holds an override.
- `POST /entities/{id}/move` moves a variant to a parent at the same level of a tree with the same
  definition. Its values move with it and projections below it are rebuilt. It is not written to a
  change set.
- Levels of a definition that trees use are changed through `preview-migration` and
  `apply-migration`. The preview lists entities whose level disappears, missing or colliding axis
  values (blocking) and values stored at a level that no longer owns the attribute. Applying is one
  transaction and refuses to run while blocking; misplaced values are removed only when asked.
- A channel has `syndication_level` (null means the root). `GET /channels/{channel}/export` returns
  the entities at that level with inherited values resolved. A branch that ends above the level is
  exported at its last level.

## Identity (#9)

Entities have an internal UUID plus an `external_identifier` table `(entity_id, system, id)` for ERP
item number, GTIN, supplier SKU, or a channel id. Sync, supplier onboarding and round trips depend
on it. A SKU is never the primary key. Identifiers attach to whichever level the other system knows.

Implemented: the primary key is `(workspace_id, system, id)`, so an id is unique within its system
while an entity can hold several per system. Any entity, parent or variant, can carry identifiers.
The API lists, adds and removes them per entity, and looks an entity up by `system` and `id`.

The systems are defined per entity type in `entity_type_identifier_type (entity_type, code, label,
format)`, where `code` is the system. Every write of an identifier checks that its entity type has the
system and that the identifier has its format (`text`, `digits` or `gtin`). A changed format is only
checked on new identifiers. A type in use cannot be deleted: a write holds a lock on the type until it
commits, and a deletion counts the use after it has removed the row.

`entity_type_primary_identifier (entity_type, attribute | identifier_type_code)` holds what identifies the
records of a type to people (#477); a type without a row shows ids. Foreign keys keep an identifier type
in use from being deleted, and changes that would make a chosen attribute ambiguous (not unique, localised,
scoped, archived or local to something else) are refused. It is read per record: the value the record
holds itself, from `search_value`, or its oldest external identifier of the type. Nothing is inherited, as
a variant is not identified by the number of its parent.

`entity_type_title_attribute (entity_type, attribute)` holds the text attribute that names the records of a
type (#573). It only comes first in the order titles are picked in, before key attributes, so a type without a
row, and a record without a readable value for it, gets the first text value as before. The order is in
`readTitles` and `readTree`, in the SQL of `titlesOf`, and on the record page; the first two and the page share
`compareForTitle`. Changes that would make a chosen attribute unusable (another type than text, archived or
local to something else) are refused.

### Import sources and delta sync (#13)

An upstream system that sends files is an `import_source (workspace, code, name, match column and
system, columns, create_spec)`. Its values are candidates with source `import:<code>`, so the
attribute's precedence decides between it and local edits, and an import replaces only what that
system set before. A column maps to an attribute, locale and channel, and can translate upstream
codes to option codes or name references by an identifier system. A row whose identifier matches no
record is reported, or creates a root record when the source has a `create_spec`. An empty cell
removes the source's own candidate.

`import_fingerprint (workspace, source, record_key) -> entity, hash` holds what a source last applied
to each record: a hash of the mapping and the row's mapped cells. An import skips a row whose hash
is unchanged before parsing anything, so a full upstream drop applies only the delta. Rows with
errors are not fingerprinted, a changed mapping changes every hash, and deleting the record drops
its fingerprints. Records missing from a file are left alone; withdrawals need an explicit
mechanism. JSON pushes through the same sources are planned (#150).

## Category trees (#6)

A workspace has any number of independent trees: at most one `master` taxonomy, plus `channel`
trees for a channel or a retailer (Google, GS1 GPC, Amazon). A tree does not belong to a channel.
Channels choose the trees they use (see [Channels and category trees](#channels-and-category-trees)),
so one tree can serve several channels.

- A `category` has a code unique within its tree, a label, a sort order and an optional parent. The
  parent is in the same tree, enforced by a composite foreign key on `(workspace_id, tree_code,
  parent_id)`. Moving a category moves its subtree, and a move that would make a category its own
  ancestor is refused. A move can also give a `position` among the categories of the new parent, which
  are then numbered from 0 in `sort_order`; without one the order is left alone.
- `entity_type.can_be_categorized` (#541) says whether records of the type can be placed in categories.
  It is off unless given, cannot be switched off while records are placed, and decides which types are
  counted in the category trees. `assignCategory` checks it for every new placement.
- `entity_category` places an entity, at any variant level, in any number of categories, in one or
  several trees. Nothing limits an entity to one category per tree.
- The master tree cannot be deleted. A tree with categories, a category with children and a
  category with placed entities cannot be deleted either.
- [Imported taxonomies](#imported-taxonomies-191) are trees too, and own categories are mapped to
  them.

### Imported taxonomies (#191)

A tree with a `source` (`google`, `amazon` or `etim`) is an imported taxonomy. It belongs to the workspace,
its categories carry the channel's `external_id` and can only be changed by importing a new version.

- A new version never deletes: a category that is gone is marked `retired_at`. Mappings and
  placements keep exporting it until they are moved, and nothing new can point to it.
- `category_mapping` maps a category to one category per imported taxonomy. A record can be placed
  directly in the taxonomy, in at most one category, which overrides the mappings.
- A record's category in a taxonomy is, in order: its own placement, that of a variant parent, then
  the mapping of the categories it (or else a parent) is in. A category without a mapping uses that
  of its nearest ancestor. Of several, the master tree wins, then tree code, depth and category code.
- A channel exports the category of the imported taxonomy it uses in the `classification` role.
- An `etim` tree holds the groups (`EG…`) and classes (`EC…`) of an ETIM release; the features, values and
  units of its classes are in `etim_feature`, `etim_value`, `etim_unit`, `etim_class_feature` and
  `etim_class_feature_value`, replaced by each import. Activating a class creates attributes `etim_ef…` (suffixed
  with the unit code when the feature has a unit, and `_from` / `_to` for a range), a group `etim_ec…` and a family
  of the same code.
- `taxonomy_update` holds what an import changed. Removals, additions, renames and moves follow from
  the ids. Splits and merges are not stated in the files: they are inferred from names and places,
  and shown as likely. An uploaded change list (#561) is kept apart in `change_list`: all changes with those
  it states (marked `exact`) in place of the inferred ones, and the rows that match neither version. It applies
  as long as it is there; `changes` always keeps what was inferred.
- A model export carries an imported tree without its categories, and mappings by the channel's ids.
  A mapping is left out where the taxonomy has not been imported.

### Channels and category trees

A channel uses any number of trees, and a tree can serve any number of channels. Each link has a
role, set from the channel:

- `navigation`: how the channel lets people browse its products.
- `classification`: the taxonomy the channel exports, such as a retailer's.

`channel_category_tree` is keyed by `(workspace_id, channel_code, tree_code, role)`, so a link
appears once, a tree can hold both roles in a channel, and a channel can have several trees in a
role. More roles can be added later. Deleting a channel removes its links. A tree that a channel
uses cannot be deleted.

Trees and channels each belong to a [catalog](#catalogs) or to the whole workspace
(`catalog_code` is null). A channel can use the trees of its own catalog and the workspace-level
trees, and a channel outside any catalog can only use workspace-level trees. The API enforces
this when links are set, when a channel moves to another catalog and when a tree moves. The
master taxonomy always belongs to the workspace.

## Amazon listings (#192)

`delivery_target.amazon` holds the settings of an `amazon_listings` target: the marketplace, seller,
export fields for SKU, price and stock, and for each Amazon product type the browse nodes that take
it, its variation theme and what fills its attributes.

- `amazon_item (target_id, entity_id)` is what the target has listed of a record: SKU, parent SKU,
  product type, ASIN, a hash of the content and one of price and stock, the status, Amazon's issues
  and the channel rejections they made. It has no key to the record, so a deleted record can still be
  delisted. The parent of a variant family is the item of its root. The fast path updates the hash of
  price and stock along with the row in `channel_listing`, and leaves the hash of the content alone, so
  that a full delivery sends only what it did not. `run_id` is the delivery or release that sent it last (#699), whose
  report gets what Amazon finds later; it has no key, as the run may be purged.
- `amazon_product_type (target_id, product_type)` caches the schemas, which differ by marketplace
  and seller.

## Google Merchant Center products (#564)

`merchant_item (target_id, entity_id)` is what a `google_merchant` target has sent of a record: the
offer id, language and feed label that name the product, the delivery that sent it last, the status
(`sent`, `accepted`, `issues` or `deleted`), Google's issues and the channel rejections they made.
Like `amazon_item` it has no key to the record, and none to the delivery, which may be purged. What
Google disapproves after a delivery is also in that delivery's `delivery_rejection` rows, with the
reason `processing`.

## Channels, locales, classification, assets

- **Channels** have locales, currencies, category trees (each with a role), completeness
  requirements, output transforms, and the variant level they syndicate.
- **Locales** have fallback chains.
- **Classification** links an entity to nodes in several trees. Retailer taxonomies (Google,
  Amazon, ETIM, GS1 GPC) are [imported](#imported-taxonomies-191) as further trees, with mappings to
  them.
- **Assets** are files in a workspace library (#170) that records link to in a role (#163, see
  [Assets](#assets-170-163-164)). Alt text per locale, captions and language versions are in (#164); renditions per channel are not built yet.
- Channel specific content is a scope on a value, never a new attribute. A `title_amazon` means the
  model has leaked.

## Deliveries and releases (#701)

Products reach a channel in two ways: a target is **kept up to date** with live data, or **releases** send it a
frozen, approved set at a chosen time.

| Concept                | Answers                                                         | Belongs to  | State |
| ---------------------- | --------------------------------------------------------------- | ----------- | ----- |
| Delivery target        | Where products are sent, in which language and format, and when | One channel | Built |
| Channel release        | What was frozen for one channel and language                    | A release   | Built |
| Delivery run           | One sending to one target, and how it went                      | One target  | Built |
| Price and stock update | The latest price and stock between other deliveries             | One target  | Built |
| Release                | Which products go out as one frozen set, when, to which targets | Workspace   | Built |

- **A target follows one of them** (#694). `delivery_target.follows` is `live` or `releases`, and is fixed when
  the target is made: otherwise the next delivery of live data would overwrite what was released. A channel can have
  targets of both kinds.
- **Undecided targets.** `follows` is null for a target from before this rule that has had both, or neither. It
  gets both until an administrator chooses, once. The choice sends nothing and is in the audit log.
- **How a target is kept up to date** (#695) is a `live_delivery` of its own, tied to it by `live_delivery_target`, with a
  schedule named `live-delivery:<id>`. The API has it as `live` of the target. A target without one is only delivered to
  by hand. It used to be able to have several targets: migration 147 gave each of them one of its own.
- **Its criteria only narrow** what the channel publishes, also when the target is delivered to by hand. Completeness
  and readiness are those of the channel in the locale of the target.
- **Each run** is a `live_delivery_run` that starts one `delivery_run`. A target that already holds the same is skipped:
  `delivery_run.content_hash` is compared, and what `channel_listing` says it holds.
- **Only changes** (#724). With `delivery_target.send` as `changes`, a target is sent everything once and then what
  differs from `channel_listing`. `delivery_baseline` holds how far in the change feed it was compared, which products
  matched (`matched`), what the owner could see (`access`), and the records of files that may not have arrived
  (`unconfirmed`). Only products that changed since, started to match or are unconfirmed are looked at. Without a
  baseline, or with one of another layout, everything is sent. `delivery_run.content` tells which it was, and
  `removed_records` how many records it took off.
- **Scheduled full deliveries** (#725) have a job schedule of their own, `live-delivery-full:<id>`, which deletes the
  baseline. `live_delivery.full_due` is set while one waits for another delivery to end.
- **What no longer matches** is marked `unmatched` in `channel_listing`, and taken off as archived records are, unless
  the target is set to leave it there (`when_unmatched`). When nothing at all matches, the target is left as it is.
- **Only live data** goes to GDSN, where publishing is an exchange of messages.
- **Amazon and Merchant Center** (#699) are sent the rows of a release one by one. For an Amazon target the frozen
  variants also hold their root (`parent`), which is listed too. What the receivers refuse is in the
  `delivery_rejection` rows of the runs of the release. Merchant Center products are sent again after a week from the
  rows in `channel_listing`, as a run of the release that put them there. There is no rollback on these targets.
- **Price and stock updates and delistings** are not part of the choice: they go to both kinds of target, for the
  records they already hold.
- **What a target holds** is in `channel_listing`, with the release that put it there. An update of price or stock
  keeps that release.
- **A release** (#696) is a `workspace_release`: its number, products or criteria, revision, and when its job is due.
  It has one `channel_release` per channel and locale of its targets, with the plan, the frozen export and the
  outcome for that place. Releases from before this have the same id as their one
  channel release, and snapshots have one channel release too.
- **What a channel does not offer is no blocker.** The issues `outside_catalog` and `outside_conditions` are of the kind
  `outside`, and `publication.counts` tells how many products are left after each step: selected, in the assortment,
  excluded, blocked and sendable.
- **One job moves all its channel releases together**, in one transaction. They are read in one snapshot of the
  database, so what they froze is of the same moment. The state of the release follows from theirs.
- **Changes are to the whole release**, guarded by its revision. The paths under a channel can only change a release
  that has one channel release.
- **A rollback** (#700) is a `workspace_release` too, with a channel release for each one it undoes
  (`rollback_source_id`). What it restores comes from `release_delivery_receipt`, which holds what each delivery of a
  release replaced. JSON and CSV targets that track rollbacks have the current state in `target_rollback_state`; that
  of a feed is in `channel_listing`.
- **A target that failed** can be sent what was frozen for it, unless `target_holding` says it was sent something
  else since. If it was edited, a release that needed sign-off needs it once more.
- **A release adds to what a target holds** (#698). Its unit is the product, with its exported variants. A feed is
  built from the rows in `channel_listing` and those of the release; JSON and CSV targets get the rows of the release
  alone. A release can also take its products off (`action`).
- **Changed** is what differs in the row as the target receives it, after its layout and apart from the fields price
  and stock updates send. `channel_listing.layout` is the form a row was sent in; another form counts as a change.
- **Attributes that the channel has not named** (#726) are kept by their id in `channel_listing`, snapshots and the
  settings of targets. They get their code as a name only when a JSON or CSV file or the channel export is written
  (`channels/fieldNames.ts`). When the channel gives such a name to something else, the attribute gets another one, and
  `channel_listing.layout` is cleared so that everything is sent again.
- **Links to records and assets** (#727) are ids in the `values` of a stored row. What a JSON or CSV file holds of them is
  beside those in `links`: name, primary identifier and the path of the public image, as they were when the row was made.
  They are put in place when a file is written or compared (`deliveries/linkValues.ts`), so rows for other formats have
  none. A new name or image is no change of the record that links to it, so the links that a target holds are looked up
  again before only changes are sent (`deliveries/staleLinks.ts`).
- **Assets of records** (#739) are in `assets` of a stored row, for targets that are sent them, with the paths of their
  renditions. `delivery_target.assets` says whether a file without a layout of its own has them. Default alt text,
  finished renditions and rights that end are no changes of a record, so the assets of every record that a target holds
  are looked up again before only changes are sent (`deliveries/staleAssets.ts`).
- **Files of assets** (#740). For a target with `delivery_target.assets` as `files`, each asset of a stored row also has the
  key of its file in storage and the name it gets at the receiver (`assets/sentFiles.ts`). Neither the key nor its scope is
  sent. `delivery_asset_file` has what each target was uploaded, by path. `place` is a fingerprint of the server, bucket or
  folder, so a target that is moved starts over. A `delivery_run` with `assets_only` uploads files without data, and is
  passed over where the last delivery of data is looked for.
- **What a release changes on each target** (#697) is in `release_change`: the records that are added, changed or
  removed there, with the fields that differ before and after. It is written at the check and again when the release
  is frozen, as `channel_listing` is overwritten when it is sent.
- **A release is planned against `target_holding`**, the last run that changed what the target was released. When
  another release gets there first, one that waits goes back, with all its channels, to `checked` with the error `target_changed`. Its
  snapshot and sign-off are dropped, and it is captured again when confirmed.
- **A paused channel** (#692) has `channel.paused_at` and `paused_by`. Whatever starts a delivery locks the channel row
  before the target and reads it, and pausing and resuming write it, so nothing slips through between them.
- **What a pause holds back is not replayed.** A scheduled delivery leaves a `delivery_run` with the reason `paused`; on
  resume, a target whose latest full run is one gets a single delivery of the data as it is then. Archived records stay
  pending in `channel_listing`, and the baseline of price and stock updates does not move. The targets of a release stay
  `pending`, and the release has no `due` while it only waits for paused channels; resuming makes it due again.
- **Replaced renditions** move to `asset_rendition_retired` while the channel has public image links or a target that is
  uploaded files, so that links that were sent keep working and a rollback can upload the files again. Replaced originals
  and language versions move to `asset_file_retired` while any target of the workspace is uploaded files. A daily job
  deletes the files retired over a week ago that neither a target, what a target can be rolled back to nor a waiting
  release needs. Deleting an asset deletes all its files.

## Catalogs and derived workspaces

A **catalog** groups an assortment and its merchandising within one workspace. Catalogs, and the
channels and category trees that belong to them, and assortment of records and variants are built.
Catalog-scoped content, roles limited to catalogs and derived workspaces are built too.
A **derived workspace** receives a selected publication from another workspace and manages its own
data and publishing. Either can be used on its own. A derived workspace can also have catalogs of
its own.

### Catalogs

A workspace keeps one product master with shared entity types, families, product identities and
variant trees. A catalog refers to entities in that workspace. A channel can belong to one catalog
or operate directly in the workspace.

- **Assortment.** A `catalog_entity` membership records which entities a catalog carries, keyed
  by workspace, catalog and entity, with an explicit inclusion or exclusion. A variant inherits the
  closest ancestor setting unless it has an override. A style or intermediate variant belongs
  to a catalog when at least one of its sellable descendants belongs to it. A record without
  children uses its inherited or explicit setting.
  A catalog can instead be filled by conditions (#687): `catalog.criteria` holds a record filter per
  entity type. What they place are rows of `catalog_entity` marked `by_rule`, so everything that reads
  membership treats them alike. A row that is not `by_rule` was set by hand and wins. Conditions match
  root records only; variants inherit. `reconcileCatalog` runs when conditions are saved and in the job of
  the smart categories, in the order in which catalogs and categories ask for each other
  (`server/src/domain/filters/criteriaGraph.ts`). A circle is refused when a catalog, category or channel is
  saved, and readiness cannot be asked for, as it depends on membership.
  When upstream provides listing data, it can supply the baseline membership alongside explicit
  local additions and exclusions. When upstream provides product facts alone, the catalog manages
  its assortment directly.
- **Market (#688).** A catalog can have a country, a size system, locales (`catalog_locale`) and currencies
  (`catalog_currency`). A channel follows the locales or the currencies while `channel.locales_from_catalog` or
  `currencies_from_catalog` is set, and then has no rows of its own. The channel repository resolves this, so
  `ChannelDb.locale_codes` and `currency_codes` are always what applies, and nothing else has to know of it.
  A channel that leaves its catalog for none keeps what it followed as its own. Three things are left out on
  purpose: the size system only informs, sizes are not converted; locales fall back as set for the workspace, not
  per catalog; and there are no price lists, as a price attribute can have a value for one catalog.
- **Channels.** Channels in a catalog start from its assortment, follow its market or have their own locales and
  currencies, and keep their own requirements, syndication level and output rules. For example, Swedish web and stores can
  share the Sweden assortment, while a Nordic wholesale catalog can serve channels across
  several countries. The current export selects by variant depth and resolves the values. A
  catalog-aware export applies assortment membership before selecting the rows to syndicate.
  A channel can also send part of its catalog (#690): `channel.criteria` holds conditions per entity type, as
  those of a catalog do. A record is sent when it is in the catalog of the channel **and** its product either is
  of a type without conditions or is in `channel_product`, which holds the products that meet them. So conditions
  only ever narrow, and a new product is held back until it is known to match. `reconcileChannel` fills
  `channel_product` when conditions are saved and in the job of the smart categories; when conditions of a type
  cannot be used, its products stay. Code asks `channelScope` (`server/src/domain/channels/channelScope.ts`)
  and SQL the fragments in `channels/db/`; nothing should compare `catalog_code` alone to tell what a channel sends.
- **Classification.** A category tree belongs to a catalog or to the workspace, and the channels
  of a catalog use the trees of their catalog and of the workspace (built, see
  [Channels and category trees](#channels-and-category-trees)). Existing `entity_category`
  placements allow the same product to appear in different nodes in different trees. A category currently has a single label with no locale. A multilingual tree
  needs localized category labels.
- **Content (#292).** Translations that apply across the workspace are shared values. Copy for all
  channels of a catalog is a value with the catalog as its scope, see [Resolution](#resolution).
  It may be set for a record outside the catalog, where no channel uses it.

### Derived workspaces

A derived workspace is an ordinary workspace that receives a publication of selected
products and their dependencies from an upstream workspace. This supports deployments where a
local team needs its own schema, upstream update cadence or access boundary. For example, a
franchise can receive a curated set of products and then run its own web and store catalog.

Built in #400 (`server/src/domain/workspacePublications/`, contract in
`workspacePublicationsContract.ts`).

- **Connection.** The upstream workspace offers a publication (`workspace_publication`, one per pair of
  workspaces) and someone who manages the model and data of the receiving workspace accepts it. Nothing
  is written before that. An offer to an unknown workspace looks like one nobody has answered. A
  connection that would lead records back to where they came from is refused.
- **Publication.** Each publish captures an immutable version in a job: the active records of one
  selection per entity type, with everything below them, their variant ancestors, the records their
  `entity_reference` values point to (recursively), and the types, families, groups, attributes,
  variant definitions and locales these use. Only the shared value that wins at each of a record's own
  addresses is published, not the other candidates.
- **Updates.** The receiving workspace applies versions automatically or one at a time after a preview.
  Versions may be skipped, but an older one is never applied over a newer.
- **Schema.** What is missing is added; what exists is not changed or removed, apart from gaining
  options, table columns and group memberships. What was removed locally since the last version is not
  added again. Source policies and channel requirements are not published. An attribute with the same code and another type
  is left alone and its values are reported.
- **Identity.** `received_record` maps the upstream workspace and record id to the local record. New
  records start as drafts in no catalog, and their status is local from then on. A record deleted
  locally is not made again, and a merge moves the mapping to the record that remains. External
  identifiers are added when they are free.
- **Values.** They are candidates of the source `upstream:<workspace id>`, so a local edit wins by
  default and a differing upstream change raises a conflict. Local values, local-only records and
  assortment are left as they are.
- **Structure.** The family and parent are updated in subsequent versions (#408) while they match
  what was last received. A moved variant takes its subtree with it. Local structural changes are
  preserved, including on merged records whose mapping moved. Both previews show structural changes,
  and the receiving preview identifies local choices that will be kept. Failed changes are reported per
  record and can be retried. Axis values and variant definitions are set on creation.
- **Withdrawals.** A record held back upstream, or that leaves the selection, is archived or is deleted,
  is archived locally by the next version, with its values, catalogs and history. When it is published
  again it gets its earlier status back, unless someone changed that locally. Records that came along
  only as references are never archived. A selection by filter that matches nothing is refused, as it
  would withdraw everything.
- **Disconnecting.** Either side can. The records and the mapping stay, so connecting again continues
  with the same records.
- **Assets.** The asset links of the published records (role, order, alt text and hidden inherited links),
  the assets those links and `asset_reference` values use, with their details, captions and language
  versions, and the asset roles. A version names the files (#406); they are copied from the publishing
  workspace when it is applied, so a file replaced there in between is reported and comes with the next
  version. `received_asset` maps the upstream asset to the local one, and `received_record.links` keeps what
  was linked. A file, detail, alt text or order is updated only while it is as last received, and an asset
  or link removed locally is not added again. A link of this workspace in a single role is not displaced.
  A first receipt makes a new asset, flagged as a duplicate if the workspace has the file already; merging
  keeps the connection, and the merged asset keeps its own file and details. A publication never deletes
  an asset: a link removed upstream is unlinked, and a withdrawn record keeps its links.
- **Relations.** Those between records of the version are received, with the relation types that are
  missing; they never add records to a publication. `received_record.relations` keeps what was made. A
  relation is updated or removed only while it is as last received, and one removed locally is not made
  again. A withdrawn record keeps its relations. An identical local relation is left as it is.
- **Mappings.** Channels, catalogs and category trees belong to the receiving workspace, so a version
  carries the content and placements for all of the publisher's (#407), and the receiver chooses which to
  take and into which of its own (`workspace_publication.mappings`). What is not mapped is not written,
  though records and assets that only such values refer to are still received. Changing the mappings
  applies the applied version's records again, without its schema and assets, and leaves what was received
  before where it is. The publisher is not told the mappings.
- **Placements.** Categories are matched by code, and missing ones are created with their parents in the
  mapped tree, except in an imported taxonomy, which only takes what its own file has. A category removed
  locally is not created again. `received_record.placements` keeps what was placed: only those are removed
  when upstream no longer has them, and local placements are never replaced.
- **Not published.** The channel restrictions of asset links and category mappings. Received records are
  not added to the assortment of a mapped catalog.

### Access and ownership

Scope role assignments to the workspace or to a catalog within it. A workspace admin
can manage the shared schema and upstream integrations. A catalog manager can manage that
catalog's assortment, classification and copy. A user can have different roles in different
catalogs. A derived workspace can grant its own roles independently from the upstream workspace.
Users are global. A role is a set of capabilities (`role`, `role_capability`); the standard roles
(workspace admin, editor, viewer) are global and fixed, and a workspace can define custom roles of its own. A user holds a role in a workspace through
a grant (`member_grant`, several per user allowed), and grants add up. A grant covers the whole
workspace unless it is limited to catalogs (`member_grant_catalog`); locales and attribute groups
are meant to limit a grant in the same way later. Only the capabilities about records
(`data.view`, `data.edit`) can be limited, and a catalog's records are its assortment, where a
variant has its effective memberships. A limited grant applies to a record when one of the
record's catalogs is among its catalogs; a record in no catalog is reached only by grants that are
not limited. Within a record, a limited grant changes only the values of its
catalogs, where the value of a channel belongs to the catalog of the channel; shared values and those
of other catalogs can be read, not changed. Creating a record is the exception: it takes initial
shared values. Reads outside the reach answer 404, changes to a record that is visible but not
editable 403. Every endpoint declares the capability it needs (and the input fields that name
records), the server refuses any that does not, and platform administrators have all rights
everywhere.

Upstream ownership is separate from the user's role. Source-tagged value candidates can already
keep upstream data and local edits at separate addresses or as separate candidates at the same
address. The attribute ownership policy (#10) decides which of them resolves and which sources may
write, independently of the user's role. Publication also needs rules
for editing imported schema.

## Copying the model (#289)

The configuration of a workspace can be exported as one JSON document and imported into another
(`server/src/domain/modelTransfer/`, contract in `modelTransferContract.ts`).

- Everything is named by code, roles by label, never by id. Quality criteria, which have neither,
  are matched by entity type, kind, channel and what they judge.
- A section left out of the document is left as it is. Records, values, assets, members, tokens,
  service accounts, webhooks, saved views and jobs are not part of it.
- An import calls the same procedures as the API, so validation, permission checks, audit and the
  guarded migrations apply. It is one transaction: a preview runs the same writes and rolls them
  back, each in a savepoint so that all problems are found. Rebuilds of completeness and of the
  whole projection run once, at the end.
- A smart category carries its `criteria`, set last of all, so that everything they refer to is in place
  and nothing they refer to is removed after them. What the target lacks is a problem. Conditions on
  records of a reference attribute are not: records are not in a model, so those criteria are left as
  they are here, with a note. The categories get their records after the rebuilds, as conditions are
  looked up in the search index. Pins and exclusions are not part of the document.
  The conditions of a catalog are handled the same way, after those of categories, which they can ask for.
- What is only in the target is removed only when asked for. Attributes are archived; entity types
  and the master tree stay; options of a select are retired and columns of a table are kept.
  Removing what records use is refused, as it is by hand.
- Groups, attributes and entity types of a plugin are references only: the target needs the plugin.
- `apply` takes the `plan_hash` of the preview and changes nothing if the outcome is another one.
- A data model that AI suggests from a sample file is created the same way; see
  [AI suggestions](ai.md#data-model-suggestions).

## Storage

Hybrid, and it must work on both SQLite and PostgreSQL:

- `value_candidate` is the normalised write model: the truth, with provenance.
- `entity.resolved` is a JSON projection rebuilt when candidates change, shaped
  `{ attribute: { "locale|channel": value } }`. The API and grid read it. On PostgreSQL it can get a
  GIN index. It is derived and never a source of truth.
- `search_value`, the search index behind filters, facets and free-text search (see
  [Search index](#search-index-25)).
- `outdated_translation`, the translations behind the outdated filter (see
  [Outdated translations](#outdated-translations-37)).
- Completeness materialised per (entity, channel, locale), recalculated when values or
  requirements change (#17).

This avoids pure EAV, which is hard to query, and generated tables per family, which turn every
schema change into a migration.

```json
{
  "id": "6f1…",
  "type": "product",
  "family": "apparel",
  "parent": "a91…",
  "identifiers": { "erp": "100234-RED-M", "gtin": "07391234567890" },
  "values": {
    "name": { "en|": "Trail Jacket", "sv|": "Terrängjacka" },
    "short_desc": { "en|web": "…", "en|amazon": "…" },
    "weight": { "|": { "amount": 420, "unit": "g" } }
  },
  "completeness": { "web|en": 1.0, "amazon|en": 0.82 }
}
```

## History (#20, #33)

```text
change_set    workspace_id, sequence, actor, token, job, source, message, created_at
value_change  change_set, entity_id, attribute_id, locale, channel, source, old_value, new_value
```

Every write goes through a change set in the same transaction as the `value_candidate` update.
Arch Register snapshots the whole entity per version. With locales times channels that grows too
fast.

- `sequence` increases per workspace. It is allocated from a locked counter row, so that commit
  order matches sequence order and event consumers (#23) can resume from a position without gaps.
- Comparing and restoring versions (#33) reads changes between two sequences. Restoring writes a
  new change set.
- A release (#34) is a selection plus a sequence. Reading it takes the latest change per value up
  to that sequence, which will likely need materialising for large releases.
- Creating, moving and deleting entities, and every definition change, are recorded in change sets
  too (#20).
- Schema changes are versioned too (#20), with guarded migrations for risky ones (changing a type,
  changing the locale or channel settings of an attribute that has values). Schema snapshots tie
  into releases.

```text
audit_event   change_set, ordinal, workspace_id, target_kind, target_id, target_label, action,
              schema_version, entity_id, old_value, new_value
```

`audit_event` is what the audit log reads. It has no foreign keys, so the log outlives what it
describes, and it keeps the label the target had at the time. Value changes write an event next to
their `value_change` row, which stays the source for translation staleness. `schema_version` counts
the events of one definition from 1; old and new value hold the whole definition, so any version can
be read back. An attribute migration (`attributeMigration.ts`) works like the variant migration: a
preview that writes nothing, then an apply in one transaction that needs the caller to accept the
values that cannot be kept, and that is logged as a `migrate` event.

```text
entity_change change_set, ordinal, workspace_id, entity_id, kind, target_key, old_value, new_value
```

`entity_change` holds the versions of a record (#33). A version is a change set, and everything one
request changes shares it, so creating a record with its first values is one version. `kind` is
`field`, `value`, `catalog`, `relation`, `category`, `identifier`, `asset` or `asset_hidden`, and
`target_key` says which (a field name, `attribute|locale|channel|source`, a catalog code, a
relation, category or asset link id, `system|identifier`). Old and new value are null when the target did not exist before or does not
any more. A relation is recorded on both of its records. Like `audit_event` it has no foreign keys.
Comparing two versions nets the changes between them (first old, last new per target); restoring
version N applies the old value of every target changed since, through the same validated paths as
a normal edit, as one new change set. A restore stops with an error when something it needs is gone,
or when the record has been moved or restructured since, and it cannot go back to before the record
was created. `markCurrent` and changes to definitions are not versions of a record.

- Drafts and approvals (#30) are a later layer of proposed changes over these tables, as Arch
  Register's change cases are. The `proposed` candidate state covers the simple case.

## Merging records (#195)

```text
entity_merge  workspace_id, merged_id, into_id, label, sequence, merged_by, merged_at
```

A merge moves everything a record and its variants hold to a surviving record of the same type, in
one transaction and one change set, then deletes the old records. Only roots are merged through the
API; variants with equal axis values are paired and merged, the others are re-parented.

- **Values** are compared per attribute, locale and channel. Candidates move with their provenance.
  Where the two sides show different values the caller picks a side.
- **Compare, then merge.** `merge-preview` returns the choices and a `revision`; `merge` refuses a
  revision that no longer matches.
- **Old ids.** `entity_merge` maps each merged id to where it went, always in one step: merging a
  survivor repoints the earlier rows. `GET /entities/{id}` returns the survivor with `merged_from`,
  writes are refused naming it, and search by the old id finds it. Deleting the survivor deletes the
  rows.
- **History.** The merged record's versions are listed on the survivor. Neither they nor the
  survivor's versions from before the merge can be restored.
- **Events.** The old record is audited as `merge`, and the change feed reports it as
  `record.deleted` with `merged_into`.
- **Not rewritten.** Saved view filters that hold an old id. If one upstream system knew both
  records, the survivor has two identifiers in it, and the preview warns.

## Relations (#7, #8)

Typed relations follow Arch Register: a `relation_type` defines the allowed ends and its own
attributes (such as quantity for bundles and kits), and an `entity_relation` links two entities, with
direction. Reference entity links (#8) and associations (#7) both use this.

- **Relation type.** Keyed by `(workspace_id, code)`. It has a label and a label for each end
  ("Accessories" and "Accessory of"), the entity types allowed at each end (empty means any), and
  `fields`, the attributes each relation carries. Associations such as cross-sell, accessory and
  replacement have no fields. Bundles and kits have a required `quantity`.
- **Fields.** A small set of kinds (`integer`, `decimal`, `text`, `boolean`) with `required` and a
  `min`, stored as JSON on the type. The values are JSON in `entity_relation.data`, keyed by field
  key. They are deliberately not attributes, so they do not wait for the attribute type plugin
  contract; moving them there later keeps the data.
- **Rules.** `unique_endpoint_pair` allows one relation per source and target. `acyclic` rejects a
  relation that would make a cycle, so a bundle cannot contain itself, directly or deeply. A relation
  from an entity to itself is never allowed (a `CHECK`). Both are enforced in the handler, in a
  transaction.
- **Ends.** Any entity can be an end, a root or a variant at any level.
- **Changing types.** Everything but the code can change. A change of the ends, fields or rules that
  existing relations do not fit is refused, naming what is in the way, and a type that still has
  relations cannot be deleted, so existing data never stops matching its type. Field keys do not
  follow their labels. The type is locked while it changes, and shared by those writing relations.
  Restoring a version checks its relations against the type as it is now.
- **API.** `/relation-types` manages types, `/relations` creates, updates and deletes relations, and
  `/entities/{id}/relations` lists both directions with the entity at the other end. Anyone signed in
  can read; changes require an administrator.

## Assets (#170, #163, #164)

The library is the `asset` table (the file in `FileStorage`, its metadata and tags). A record gets
assets by linking them, in a role, at the level of its variant tree where they belong:

```text
asset_role         workspace_id, code, label, kinds, single, demote_to, sort_order
asset_link         workspace_id, id, entity_id, asset_id, role_code, sort_order
asset_link_hidden  workspace_id, entity_id, link_id
asset_link_alt     workspace_id, link_id, locale, text, updated_by, updated_at
asset_locale_file  workspace_id, id, asset_id, purpose, locale, file_key, content_type, size, sha256
```

- **Roles** are configured per workspace (`/asset-roles`) and seeded with main image, gallery,
  detail, lifestyle, swatch, 360° spin, product video, size chart, care instructions, certificate,
  test report and safety information. `kinds` says which kinds of asset a role takes. A `single` role
  (the main image) allows one link per level; when another asset takes its place the old link moves
  to `demote_to`, or is unlinked when that is empty or cannot take it.
- **Roles of a type (#480).** `entity_type.asset_roles` (JSON) says which roles records of the type
  accept: a list of `{ role, kinds }`, where null `kinds` means every kind the role takes. A null
  list accepts every role, also later ones; an empty list accepts no assets, which is how a type
  starts. `narrowRoles` combines it with the roles of the workspace, and every new or moved link is
  checked against the result. Links from before a type stopped accepting them are kept and resolve
  as before; `/entity-types/{id}/disallowed-asset-links` lists them. Deleting a role, or a kind it
  takes, takes it out of the types that name it.
- **Links.** One asset can be linked on any number of records, and once per record and role. The
  link is on the level it belongs to, and nothing is copied down. `sort_order` orders a record's
  links within a role. An asset with links cannot be deleted (the reference has no `ON DELETE`
  action), and a role with links cannot be deleted.
- **Inheritance** follows value resolution: `resolveAssets` takes the chain of a record, its links
  and its hides, and decides what the record has. Multi-link roles collect the links of every
  level, the nearest first. In a `single` role the nearest level with a link that is not hidden
  wins, so a level without its own main image gets the nearest ancestor's.
- **Hiding.** A record hides an inherited link for itself and everything below it with an
  `asset_link_hidden` row, and shows it again by deleting the row. A record cannot hide its own
  link (it unlinks it), and a hide made on a level above cannot be undone from below. Moving a
  variant keeps its links and hides; what it inherits comes from the new parent. Deleting a link
  deletes the hides of it.
- **History and events.** Linking, moving, ordering and unlinking are `asset` changes on the record
  the asset is linked on, and hiding and showing are `asset_hidden` changes on the record that hides
  it; both carry the asset's name at the time. They are part of the versions of a record, can be
  restored, and reach the change feed as `record.updated` events.
- **Localised metadata (#164).** Alt text belongs to the link (`asset_link_alt`, one row per link
  and locale), so one image can describe itself differently on two records, and it goes with the
  link. An image can have a default alt text (`asset_alt`, one row per asset and locale; #483) that
  its links use. The order is locale first, in `resolveAlt` of `api-types/altText.ts`: for the
  locale and then each locale of its fallback chain, the text of the link, then the default of the
  asset. So a locale has alt text when the link or the asset has it in exactly that locale, which is
  also what counts towards completeness and the library filter. A default is not a change to a
  record, so it is not in history or the change feed. A caption (WebVTT, for a video) or language version (PDF, for
  a document) belongs to the asset (`asset_locale_file`, unique per asset, purpose and locale; the
  bytes are in the `asset-locale-files` scope of `FileStorage`). Setting or clearing alt text is an
  `asset_alt` change on the record, with the target `link|locale`, so it is versioned and restored
  with the record; unlinking records the removal of each alt text. A role with `alt_required`
  makes every effective image of a record in it a required cell for each enabled locale of each
  channel, listed in `missing` as `asset_alt:<link id>`; rescoring follows alt, default alt, link, hide
  and role changes, for the record and the records below it.
- **API.** `/entities/{id}/assets` lists a record's links with whether each is inherited, hidden
  and effective, and links, moves and unlinks; `/entities/{id}/asset-order` orders a role;
  `…/assets/{link}/hidden` hides and shows; `…/assets/{link}/alt/{locale}` sets alt text;
  `/assets/{id}/alt/{locale}` sets the default alt text;
  `/assets/{id}/locale-files/{purpose}/{locale}` sets, downloads and deletes captions and versions; `/assets/{id}/usage` lists where an asset is used.

## Decide now, build later

Expensive to change, so settled here: value addressing (entity × attribute × locale × channel ×
source), entity types as a generic concept, the variant tree in the entity table, external
identifiers, and the attribute type contract. Catalog-scoped values are a planned extension to
value addressing.

Can wait: workflow states beyond `proposed` and `active`, releases, the rules engine, and the search
backend.

## Open questions

- **Workspace and catalog roles.** Define the permissions for each role and which roles can
  delegate access.

## Not taken from Arch Register

- Fields embedded as JSON in each schema, with shared field groups added on top.
- Whole numbers only, and generic cardinality on every scalar type.
- Field rename and removal migrations; immutable codes and types avoid them.
- Shared enumerations. Options belong to one attribute; shared lists of rich values are reference
  entities.
- A single JSON blob and a whole-entity snapshot per version.

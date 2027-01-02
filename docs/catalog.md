# Catalog and records

## Attributes

Attributes describe what can be recorded about a product. Each has a permanent `code` and `type`,
optional type-specific settings and any number of attribute groups. The [data model](data-model.md#attributes-2)
lists the core attribute types and how their values are stored.

Measurements belong to a built-in unit family (length, area, volume, weight, temperature, power,
energy). `convertMeasurement` and `normalizeMeasurement` in `packages/api-types/src/measurementUnits.ts`
convert between units and to the base unit of the family. Values are checked by `parseAttributeValue`
in `packages/server/src/domain/attributes/attributeValues.ts`.

Attributes are archived rather than deleted, and select options are retired rather than removed, so
stored values stay valid. Everyone signed in can read attributes; administrators manage them under
`/api/workspaces/{workspace}/attributes` and `.../attribute-groups`, or in the web app. Plugins can
add attribute types, attributes, groups, entity types, rules, connectors and AI providers under a
namespaced code. Workspaces can also upload sandboxed pull and push connectors, translation services and AI providers.
See the [plugin guide](plugins.md) for details.

`pnpm bootstrap` loads examples of every core attribute type, including prices, measurements,
nutrition tables, and references to other records and assets.

## Entity types and entities

An entity type (product, brand, ...) defines a kind of record. It has base groups that every one of
its families includes, and a default family that is created with it. An entity belongs to one type
and one family, and may have a parent of the same type for variants; its system fields (id, type,
family, parent, status, timestamps) are columns. Administrators manage types and families under
`/api/workspaces/{workspace}/entity-types` and `.../families`, or in the web app, and entities under
`.../entities`. Plugins add types with a namespaced code (`<plugin>.<code>`) that only the plugin can change.
See the [plugin guide](plugins.md).

An entity type lists its identifier types: the external identifiers its records can have, each with a
code (the `system` of the identifiers), a label and a format (any text, digits only, or a GTIN).
Identifiers of any other type are refused, by hand, in the API and in imports, so a type without
identifier types takes none. They are managed under `.../entity-types/{id}/identifier-types`,
and one can be removed only while no record uses it. The demo products have
`erp`, `gtin` and `supplier`.

An entity type can also have a primary identifier, which people see instead of the id of a record in the
record list, on the record page and in quick search. It is an identifier type, or a text attribute that
refuses duplicates (`unique`), has no locales or channels and applies to the whole type. It is set with
`PUT .../entity-types/{id}/primary-identifier`. The demo products use `erp`.

The title of a record is its first text value, key attributes first. An entity type can name a title attribute,
whose value then comes before the others: a text attribute that applies to the whole type, with or without
locales and channels. It is set with `PUT .../entity-types/{id}/title-attribute`.

The order of `base_group_ids` is the order in which records of the type show the groups. The groups a family adds
come after them, in the order of its `group_ids`; `GET .../families/{id}/effective` lists them all in `group_ids`.
For the types of plugins, the plugin decides the order.

An entity type can hide attributes of its groups with `PUT .../entity-types/{id}/hidden-attributes`. Its records
do not have them, in any family; stored values are kept as dormant values and return when the attribute is shown
again. An attribute that is required, names or identifies the records, or is used in variant levels cannot be
hidden, and neither can those of the types of plugins. A single family hides attributes in the same way with
`PUT .../families/{id}/hidden-attributes`, of the base groups or its own. While it does, the type cannot
require the attribute, or be named or identified by it.

### Requirements, scope and dormant values

Requirements say which attributes are required per channel. `.../channels/{channel}/requirements` lists
them for one channel, with where each is set. They are set on an entity type or a
family (`.../requirements`), and a family's effective requirements are the union of both, so it can
tighten but not loosen. `.../families/{id}/effective` returns the attribute set and the effective
requirements. Attributes and groups have a scope (global, entity type, family or plugin): entity
type scope is enforced, family scope warns, and local items are hidden from lists unless
`include_local=true` is passed (search finds them) and can be promoted or demoted. Values can only
be written for attributes of the entity's family; after a family change, or when
an attribute is hidden, the others stay stored as dormant values. See the [data model](data-model.md).

### Variants

A family can have variant definitions: levels (model, colour, size, ...), the axes that tell siblings
apart, and the attributes owned by each level. A root names its definition, and each variant gives
the axis values of its level. Values are inherited down the tree and resolved on read; an attribute
can only be edited at the level that owns it, unless the attribute is overridable, when a variant can
set its own value. `inherited` and `overridden` in the value responses tell whether a value is set on
the entity or on an ancestor, or overrides one. Definitions are managed under
`.../families/{family}/variant-definitions`; changing the levels of a tree that exists goes through
`preview-migration` and `apply-migration`. A channel's `syndication_level` decides which level
`.../channels/{channel}/export` flattens to.

## Imported taxonomies

Under Categories, "Import" adds a channel's own category structure as a read-only tree:

- **Google**: fetched from
  [taxonomy-with-ids.en-US.txt](https://www.google.com/basepages/producttype/taxonomy-with-ids.en-US.txt),
  or uploaded in that format.
- **Amazon**: upload a browse tree report (XML), requested in Seller Central or through the Selling
  Partner API (`GET_XML_BROWSE_TREE_DATA`). Large reports may exceed `IMPORT_MAX_FILE_BYTES`; ask
  for the report of one branch, or raise the limit.

- **GS1 GPC**: upload a GPC release (XML, or a ZIP holding it). Segments, families, classes and bricks
  become the categories; brick attributes are not imported.
- **ETIM**: upload an ETIM release in the IXF format (XML, or a ZIP holding it) and pick the language
  of the labels. Groups and classes become the categories; the features, values and units of each class
  are stored for classifying products.
  Classify a record in a class and choose "Use ETIM features" on its Classification tab (or call
  `POST /entities/{id}/etim`): the class is activated (`POST /etim/trees/{tree}/classes/{class}/activate`),
  creating an attribute per feature (`etim_ef…`), a group and a family `etim_ec…`, and the record gets the family.

The import runs in the job server. Link the tree to a channel in the `classification` role to have
its exports and deliveries carry the category, map your own categories to it from their pages, and
import again when the channel publishes a new version.

The job server checks Google's file for a new version every day at 05:30 UTC, when a workspace holds the
Google taxonomy. Users who can edit the schema, and administrators, get one notification per version, with
a link to the tree to import it into. To switch the check off, clear Enabled for `check-google-taxonomy`
on the System jobs page under Settings.

The files do not say which categories were split or merged, so an update shows those as likely. If the
channel tells, upload a change list on the update's page: CSV or XLSX (its first sheet) with the columns
`old_id` and `new_id`. Several new ids go on separate rows, or in one cell separated by `|`, `;` or `,`.

```csv
old_id,new_id
1001,2001|2002
1002,2003
1003,2003
```

## Record detail

Opening a record in the catalog shows its values by attribute group, for a chosen locale and
channel. Each attribute is saved on its own through `values.set` (or `values.remove` when emptied).
Attributes that are not localizable or scopable are stored under `*`. A rejected value is shown on
the attribute it concerns.

A record in a variant tree also has a Variants tab: the tree, and a matrix of the combinations of
the first two levels' axes (when both are a single select) where a missing combination is created
with one click. `entities.tree` returns the whole tree with the axis values of each variant. On a
variant, the editor holds the attributes set at its own level and the overridable ones from above;
an overridable attribute offers an Override action, and an overridden one is marked and has Remove
override. The other values that flow down are listed in an "Inherited from above" table with the
level they come from and a link to edit them there. Attributes owned by a level below are not shown.
A variant's Inheritance tab shows its attributes by the level that defines them, with a column per
level from the root down saying whether the value is set, inherited, overridden, missing or not
allowed there. Selecting a row explains the value, and an override can be reset, which is saved with
the other changes of the record. An override that is meant can be marked as reviewed, which is saved
at once with who did it and when. Reviewed overrides are left out of the overrides filter and of the
counts on the Variants tab unless Show reviewed is on, and the mark goes when the override or the
value it replaces changes.
A variant is
moved to another parent at the same level from the more-actions menu. A new record can name a
variant definition, which is how a tree starts.

Every record has a Classification tab with its categories (grouped by tree, assigned and removed
through `classification`), its relations (grouped by type and direction, added by choosing the
relation type, the type of the other record and the record itself, which is searched with
`entities.search`) and its external identifiers. An identifier is edited by replacing it, because an
identifier is unique within its system across all records.

Users with `data.edit` can also set the status (draft, active or archived) and change the family
of a record from its header, and delete it. Changing the family keeps values outside the new family
as dormant values; it is not possible for a variant tree. `entities.delete` removes the record with
its values, identifiers, category links and relations, keeps its change history, and is refused with
409 while the record has variants.

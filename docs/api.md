# HyllaHQ API

Everything HyllaHQ does can be done through its API; the web app uses nothing else.

## Style

The API is REST over JSON, under `/api`. It is not GraphQL, and there are no plans for that.

- **Contracts are the source of truth.** Each area has an oRPC contract in `packages/api-types`
  (`*Contract.ts`) that declares its route, input, output and who may call it. The server
  implements the contracts and the web app calls them with a typed client, so the three cannot
  drift apart.
- **OpenAPI.** `GET /api/openapi.json` serves an OpenAPI 3.1 document generated from the
  contracts. It needs no sign-in. Each operation's description ends with who may call it. Give
  new procedures a `description` when the route alone does not say what they do. A copy is
  checked in at [`docs/openapi.json`](openapi.json); run `pnpm openapi` after changing a contract
  to regenerate it. CI fails when the copy is out of date (`pnpm openapi:check`).
- **Paths** are nouns under the workspace (`/api/workspaces/{workspace}/entities/{id}`). Writes
  use `POST` (create, or an action such as `…/move`), `PUT` (replace), `PATCH` (change the fields
  given) and `DELETE`.
- **Names** are `snake_case` in JSON and query parameters. Times are ISO 8601 strings in UTC.
- **Names of the model**, of entity types, families, attribute groups and attributes are given as `label`, in the model
  language of the workspace (the locale with `is_model_language`), and as `labels`, by locale. To translate one,
  send `labels` when it is created or changed: it replaces all translations, and leaving it out keeps them.
  Names inside other responses, such as `family_label`, are in the model language for API tokens.
- **Values** are addressed by attribute, locale and channel. `*` means "not localised" or "not
  channel specific", and it is never `null`.

## Authentication

Send `Authorization: Bearer <token>` with every request. The token is one of these:

- **An API token** (`hqt_…`). A token belongs to one workspace and carries a chosen subset of its
  owner's access, optionally limited to catalogs, locales and attribute groups. It never has more
  than its owner has now. Tokens cannot do what is meant for a person: account and token
  management, webhooks and service accounts.
  - **Personal tokens** are created by a user under Settings > My API tokens (`/api/auth/tokens`).
    They stop working when that user loses access.
  - **Service account tokens** are for integrations. A service account is a member of one
    workspace that is not a person. It has roles like any member, has no password and cannot sign
    in. Workspace administrators (`members.manage`) create service accounts and issue their tokens
    under Settings > Service accounts (`/api/workspaces/{workspace}/service-accounts`). Prefer them
    for systems such as an ERP or a webshop, so the integration does not depend on the person who
    set it up. Deactivating an account stops all of its tokens at once.
- **The access token of a session** (`/api/auth/login`). The web app keeps it in a cookie.

A token's last use is recorded. Changes made with a token are marked in history, the audit log,
the change feed and value provenance with the token and its owner.

## Agents (MCP)

Each workspace is an [MCP](https://modelcontextprotocol.io) server at
`/api/workspaces/{workspace}/mcp` (Streamable HTTP). Agents can read the model, search and read
records, and propose new values, which become change requests for a person to approve.

`search_records` takes `conditions`, the [record filters](#record-filters) of the API with codes in
place of ids. `describe_model` lists the codes, and which tests each attribute takes; `search_categories` finds
the codes of categories.

It takes an [API token](#authentication) only. Create one under Settings, for yourself or for a
service account, with "Propose changes only": the token can then write nothing directly, through MCP
or the REST API. A service account also keeps the agent apart from the person who approves. To add it
to Claude Code:

```bash
claude mcp add --transport http hyllahq http://localhost:3100/api/workspaces/default/mcp \
  --header "Authorization: Bearer hqt_…"
```

Proposals change values of existing records only. Clients that require OAuth cannot connect.

## Errors

Errors have a status code and a JSON body with `code` (such as `BAD_REQUEST`), `status` and
`message`, and sometimes `data`. When values are rejected, `data.field_errors` gives the message for each
value, keyed `attribute_id:locale:channel`.

| Status | Meaning                                                                       |
| ------ | ----------------------------------------------------------------------------- |
| 400    | The input is not valid                                                        |
| 401    | No token, or one that is invalid, expired, revoked or whose owner is inactive |
| 403    | The caller can see the thing but may not do this                              |
| 404    | Not there, or out of the caller's reach, so ids cannot be probed              |
| 409    | A conflict, such as a code or identifier in use                               |
| 413    | An upload is larger than allowed                                              |
| 415    | An upload is not of a type that is accepted                                   |
| 429    | Too many failed sign-ins; see `Retry-After`                                   |

## Paging

- **Records** page by key. `GET …/records` returns `next`; pass it back as `after` until it is
  `null`.
- **The change feed** pages by position. `GET …/events` returns `position`; pass it back as
  `after`. A position never falls in the middle of a change set.
- Older list endpoints are not paged yet (`entities.list`) or use `limit`/`offset`
  (`entities.search`). Use `records` to read the whole catalogue.

## Quick search

`GET /api/workspaces/{workspace}/search?q=` finds records of every type, variants included, for
jumping to one. `q` (at least three characters) is matched against text values in every locale and
against external identifiers, ignoring case, and against the exact record id. Each record is listed
once with its best match: exact matches first, then prefixes. `limit` is at most 20, and `more`
tells whether there are further matches. Only values the caller may read are matched. A very common
text is ranked among the first 5000 matching values only.

When the entity type has a primary identifier, `identifier` is the one the record itself has. It is
left out when there is none or the caller may not read it. `entities.search` and `entities.get` return it too.

A `title` is the record's value of the title attribute of its entity type (`title_attribute_id`). When the type
has none, or the record has no value the caller may read, it is the first text value, key attributes first.

## Search and facets

`GET /api/workspaces/{workspace}/entities/search` pages through the root records of one
`entity_type_id`. `record_filter` says which, as [conditions](#record-filters) in JSON:

```
record_filter={"match":"all","conditions":[{"field":"status","op":"none_of","values":["archived"]}]}
```

Beside it, `locale`, `completeness_channel`, `completeness_locale`, `signal_channel`, `signal_kind`,
`signal_locale` and `signal_sort` choose what the list shows and how it is sorted, and narrow nothing.

`GET …/entities/facets` takes the same filter and `facet_ids`, comma separated: `status`,
`family`, `category`, and ids of select, multi-select and yes/no attributes. Each facet lists its
values with the number of root records, counted with every condition but those about itself; where any
condition may match, all of them count. Only ask for the facets you show, as each is counted separately.

### Record filters

A record filter is `{ "match": "all" | "any", "conditions": [ … ] }`, with at most 40 conditions. The same
format selects records in searches, saved views, smart categories (in `criteria`), releases, live
deliveries, workspace publications, exports, tasks and bulk actions. The bodies of those take it as an object.
The MCP tool `search_records` takes the same conditions with codes instead of ids.

| `field`         | Asks                                                                        | With                                              |
| --------------- | --------------------------------------------------------------------------- | ------------------------------------------------- |
| `attribute`     | the value of an attribute, see below                                        | `attribute_id`, `op`, `locale`, `channel`         |
| `status`        | the status                                                                  | `op`, `values`                                    |
| `family`        | the family                                                                  | `op`, `values`                                    |
| `catalog`       | the catalogs the record is in                                               | `op`, `values`                                    |
| `category`      | the categories it, or a variant, is in, those below them included           | `op`, `values`                                    |
| `uncategorized` | that it, with its variants, is in no category of the tree                   | `tree`                                            |
| `identifier`    | whether it has an external identifier: `op` is `is_not_empty` or `is_empty` | `op`, `system`                                    |
| `channel`       | that it is in the channel's catalog; every record when the channel has none | `channel`                                         |
| `text`          | text in the id, external identifiers or text values, 3 characters or more   | `text`                                            |
| `outdated`      | an outdated translation into the locale                                     | `locale`                                          |
| `completeness`  | the score in percent                                                        | `channel`, `locale`, `min`, `max`                 |
| `readiness`     | `ready` or `not_ready`                                                      | `channel`, `locale`, `value`                      |
| `signal`        | the latest value of a channel signal                                        | `channel`, `kind`, `locale`, `statuses` or limits |

Elsewhere `op` is `any_of` or `none_of`. For an attribute it is one of these, as far as the type allows
(400 otherwise):

| `op`                       | Holds when                                                | Types                                                          |
| -------------------------- | --------------------------------------------------------- | -------------------------------------------------------------- |
| `any_of`, `none_of`        | one, or none, of `values` is there                        | select, multi-select, yes/no, entity reference                 |
| `equals`, `not_equals`     | the whole `value` is that, a list in any order            | those, and text, number, measurement and date                  |
| `range`                    | the value is from `min` to `max`, both included           | number, measurement (in the base unit) and date (`YYYY-MM-DD`) |
| `contains`, `not_contains` | `text` is part of it, ignoring case; 3 characters or more | text and rich text, which is read without its markup           |
| `at_least`, `at_most`      | it has that `count` of values, or more or fewer           | multi-select, and entity reference to several                  |
| `is_empty`, `is_not_empty` | there is no value, or one. False and 0 are values         | every type                                                     |

- **Variants.** A record matches when it or a variant below it does. A negative (`none_of`,
  `not_equals`, `not_contains`, `at_most`, `is_empty`) is the exact opposite: it holds when neither the record nor any variant matches
  the positive. Where all conditions must hold, one on a catalog or channel also limits which variants
  count for the others.
- **No value.** `none_of`, `not_equals`, `not_contains`, `at_most` and `is_empty` hold for a record without a value, also when its
  family does not have the attribute. Add `is_not_empty` to leave those out.
- **Place.** `locale` and `channel` decide which values are read: the one there, or else one without
  them. Values from a fallback locale do not count. Without `locale` a value in any locale does.
- **Access.** What the caller cannot read matches nothing, also not `is_empty`.
- **What is gone.** A condition about something that has been deleted matches nothing in a search. A smart
  category then keeps its records and lists the condition under `problems`; releases, live
  deliveries and publications fail with the reason `broken_criteria`, and an export fails with a message.

### Filters from before conditions (deprecated)

The parameters below still work, and so do `filter`, `query` (saved views) and `rule` (smart categories)
in bodies and responses, and `family_ids` with `conditions` in rules. Use `record_filter`, `list_options`
and `criteria` instead. In rules, `target` with `action` also still work for a rule with one action; use `actions` with
`locales`, `channels` and `mode` instead. They are left out of the answer for a rule with `catalogs`, which sets defaults for
whole catalogs and has `channels: ['*']`. Leaving `catalogs` out of an update keeps them; send `[]` to remove them.

- A search takes one form or the other (400). A body may have both when they ask the same, so that a response
  can be sent back.
- Responses have both forms, but the old one is **left out** when it cannot say the same, such as for
  `none_of` or two conditions on the text.

All of them must match:

| Parameter                                 | Keeps records                                                      |
| ----------------------------------------- | ------------------------------------------------------------------ |
| `q`                                       | whose id, external identifiers or own text values contain the text |
| `status`, `catalog`                       | with that status or catalog                                        |
| `family_ids`                              | in any of the families                                             |
| `category_ids`                            | that, or whose variants, are in any of the categories or below one |
| `uncategorized_tree`                      | that, with their variants, are in no category of the tree          |
| `identifier_system`                       | that, or whose variants, have an identifier in the system          |
| `channel`                                 | in the channel's catalog; all of them when the channel has none    |
| `attribute_filters`                       | where the record or a variant below it holds a matching value      |
| `outdated_locale`                         | with an outdated translation into the locale                       |
| `completeness_channel`, `_locale`, `_max` | at most that complete for the channel and locale                   |

Each entry of `attribute_filters` has an `attribute_id` and `values` (any of them), or `min` and
`max`. Numbers are compared as numbers, measurements in the base unit of their family, and dates as
`YYYY-MM-DD`. In a query string they are written in brackets:

```
attribute_filters[0][attribute_id]=…&attribute_filters[0][values][0]=red
attribute_filters[1][attribute_id]=…&attribute_filters[1][min]=2
```

`family_ids` and `category_ids` are lists, written in brackets like `family_ids[0]=…&family_ids[1]=…`;
a record matches when it fits any of them.

`q` takes at least 3 characters; a shorter one is refused with 400.

`locale` and `channel` decide which values `attribute_filters` read: the value at that locale and
channel, or else one without them. Without `locale` a localised value in any locale matches.
Values from a fallback locale do not.

## Bulk endpoints

At most 500 records per call, and at most 10 000 values per write. Send more in several calls.

**Read.**

- `GET /api/workspaces/{workspace}/records` pages through records, roots and variants, in id order.
  It filters by `entity_type_id`, `family_ids`, `parent_id`, `status` and `catalog`. The `catalog`
  filter matches the root's membership, so it includes the root and its variants at any depth.
- With `root_matches=true` and an `entity_type_id`, `record_filter` (see
  [Record filters](#record-filters)) picks root records, and every variant of a match comes
  with it.
- `POST …/records/lookup` reads records by `{ "id": … }` or `{ "identifier": { "system", "id" } }`.
  What matches nothing, or nothing the caller can see, is listed under `missing`.

Each item has the record's system fields, its `identifiers`, its `catalogs` and its `values`.
`include=values,identifiers,catalogs` picks which of the three to return, and `locales=en,sv-SE`
narrows the values.

The values are the value that wins at each address the record sets itself. A value inherited from a
parent is read from the parent, and fallback locales are not applied. These are exactly the values
to send back to set the record. Values the caller may not read are left out.

**Write.** `POST …/records/bulk` takes `records`, each with:

- `match`: by id or by identifier.
- `create`: optional; how to create the record when nothing matches. Only a match by identifier
  can create, and the identifier is attached to the new record, so its `system` must be an identifier
  type of the entity type. A variant names its `parent` by
  id or identifier, and may name a record created earlier in the same call.
- `status`: optional.
- `values`: `{ attribute_id, locale, channel, value }`. `locale` and `channel` default to `*`, and
  a `value` of `null` removes the value.
- `ref`: optional; returned with the record's result.

Records are written in order, and each one on its own, as one version in its history. When a
record fails, nothing of it is kept and the call goes on with the next. The response gives a
result per record (`created`, `updated`, `unchanged` or `error`, with `code`, `message` and
`field_errors`) and `counts`.

Values are written as hand edits (source `ui`), the same as `PUT …/values/…`, and the attribute's
ownership policy applies. A system that owns attributes should push through an import source
instead (`POST …/import-sources/{id}/records`), which writes as `import:<code>` and runs as a job.

## Asset files

The files of assets are sent and received as they are, not as forms or JSON, so that large files
are streamed rather than held in memory. Upload a new asset with `POST …/assets` and replace the
file of one with `PUT …/assets/{id}/file`. The body is the file, and `Content-Disposition` names it.
The type is read from the content, not from `Content-Type`: JPG, PNG, WebP, TIFF, MP4 and PDF are
accepted, up to `ASSET_MAX_FILE_BYTES`.

```sh
curl -X POST https://hyllahq.example.com/api/workspaces/default/assets \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Disposition: attachment; filename="moss_front.jpg"' \
  --data-binary @moss_front.jpg
```

`GET …/assets/{id}/file` downloads the file and `GET …/assets/{id}/thumbnail` gives a small WebP
preview of an image. Name and tags are changed with `PATCH …/assets/{id}`.

## Categories

`POST …/entities/{id}/categories` with `{ "category_id": … }` places a record in a category. Only records
of an entity type with `can_be_categorized` can be placed, in any category tree; for others it is refused
(409). **A type is created without it** unless it is given, and it cannot be switched off with
`PATCH …/entity-types/{id}` while records of the type are placed (409).

`GET …/category-trees/{tree}/counts` tells how many records the caller can view are in each category or
below it, and how many are in none (`uncategorized`), per entity type that can be categorized. A record
counts once, with its variants. The records themselves are found with the `category_ids` and
`uncategorized_tree` filters of the search. Imported taxonomies are not counted (400).

## Linking assets to records

An asset is linked to a record in a role (`GET …/asset-roles` lists them) with
`POST …/entities/{id}/assets` and `{ "asset_id": …, "role": "gallery" }`. The link belongs to that
record's level of the variant tree, and the records below it inherit it.
The entity type says which roles its records accept, as `asset_roles`: a list such as
`[{ "role": "gallery", "kinds": null }, { "role": "size_chart", "kinds": ["document"] }]`; `kinds: null`
is every kind the role takes. A role added later is accepted once it is listed. **A type created without
`asset_roles` accepts no assets** until they are set with `PATCH …/entity-types/{id}`. The types
of plugins cannot be changed. Linking in a role or with a kind of asset that the type does not accept
is refused (400). Links from before a type stopped accepting them are kept, have `allowed: false` and
are listed by `GET …/entity-types/{id}/disallowed-asset-links`.

`GET …/entities/{id}/assets` returns the links of the record and of every record above it, each
with `inherited`, `hidden_here`, `hidden_above` and `effective`, the last being whether the record
has the asset. A record hides an inherited link with `PUT …/entities/{id}/assets/{link}/hidden`
and shows it again with `DELETE` on the same path. Links within a role are ordered with
`PUT …/entities/{id}/asset-order`. `GET …/assets/{id}/usage` lists where an asset is linked, and an
asset that is still linked cannot be deleted (409).

## Localised asset metadata

Alt text belongs to an image link and is set per locale with
`PUT …/entities/{id}/assets/{link}/alt/{locale}` and `{ "text": "A green jacket" }`; `null` or an
empty text clears it. `GET …/entities/{id}/assets` returns it as `alt`, by locale. An image can also
have a default alt text per locale, set the same way with `PUT …/assets/{id}/alt/{locale}` and
returned as `default_alt` of the asset. For the locale and then each of its fallbacks in turn, the
text of the link comes before the default of the image. A video has a
WebVTT caption and a document a PDF language version per locale: send the file itself with
`PUT …/assets/{id}/locale-files/{caption|version}/{locale}`, and read or remove it with `GET` and
`DELETE` on the same path. Each asset lists its files as `locale_files`. `GET …/assets` takes
`missing_alt_locale` to find the images with a link that has no alt text, its own or the default, in a locale. A role with
`alt_required` makes alt text count towards completeness, where `missing` names `asset_alt:` and the
link.

## Change requests

To have changes to values approved before they go live, create a change request
(`POST /workspaces/{workspace}/change-requests`) with the record, a title and the values; the record is
not changed. It stays a draft, seen only by its author, unless `submit` is set or it is submitted later
(`/submit`). A user holding the `data.approve` capability for the record, locales and attribute groups
concerned approves (`/approve`) or rejects (`/reject`, a comment is required) it. Approving writes the
values as one version of the record and is refused with 409 when a value set by hand changed since it was
proposed, unless `overwrite_stale` is set. Only values can be proposed.

`POST …/change-requests/decisions` approves or rejects up to 100 requests by their `ids`, each on its own.
The answer lists every request as `approved`, `rejected` or `failed`, with a `reason` such as
`values_changed` or `not_allowed`. What failed is left as it was; approve a request whose values changed by
itself with `overwrite_stale`.

Only the author can change, submit, withdraw or reopen a request, and needs edit access to every value
on it. Replacing the values needs edit access to the new ones too.

## Idempotency

Bulk writes match records by identifier and skip values that have not changed, so sending the same
call again changes nothing and leaves no new versions. A client that does not know whether a call
went through can send it again. Webhook deliveries are at least once; dedupe them by event `id`.

## Keeping another system in sync

1. Read everything with `GET …/records`, page by page. Keep the `position` of the **first** page.
2. Follow the change feed from that position, by polling `GET …/events?after=<position>` or with a
   webhook (`/api/workspaces/{workspace}/webhooks`). Changes made during the read show up again in
   the feed, so nothing is missed.
3. Write back with `POST …/records/bulk`, or push to an import source.

## Change events and webhooks

Every write already opens a change set with a per-workspace `sequence`, under a lock held until
commit, and records what it changed (`entity_change` for records and values, `audit_event` for
configuration). The change feed is read from those tables, so it is never out of step with the data,
and the sequence is the position a consumer resumes from.

- `GET /api/workspaces/{workspace}/events?after=<position>&limit=<change sets>` returns events oldest
  first, with `position` (pass it as `after` next time), `head` and `has_more`. A page holds whole
  change sets. `GET …/events/head` gives the latest position, to start from now. Readers need
  `workspace.view`; record and value events also need `data.view` and are filtered like everything
  else (catalogs, locales, attribute groups). Member and role changes are not in the feed.
- Event types: `record.created`, `record.updated`, `record.deleted` (fields, catalogs, relations,
  categories, identifiers), `record.values_changed` (one per record and change set, each change with
  `attribute`, `locale`, `catalog`, `channel` and `value_source`) and `<kind>.<action>` for configuration, such
  as `attribute.updated` or `category.moved`, with the old and new definition. An event `id` is
  `<sequence>.<n>`.
- `/api/workspaces/{workspace}/webhooks` manages webhooks. A webhook belongs to the user who creates
  it, sees what they see (narrowed by its own catalogs, locales and attribute groups), and is paused
  when they lose access. Users manage their own; workspace administrators (`members.manage`) see all
  and can pause and delete them. API tokens cannot manage webhooks.
- The job server delivers: it leases due webhooks, posts the next change sets after each one's
  position as `{ type: 'events', webhook_id, workspace, delivery_id, position, events }`, and moves
  the position on a 2xx answer. Deliveries are at least once and in order; receivers dedupe by event
  `id`. A failure is retried after about 10 s, 1 min, 5 min, 30 min, then every 2 hours. After
  `WEBHOOK_DISABLE_AFTER_HOURS` of failures the webhook is `failing` and waits to be resumed; its
  position stays, so nothing is lost. `POST …/webhooks/{id}/position` delivers again from an earlier
  position or skips to `head`.
- Each delivery carries `X-HyllaHQ-Delivery` and `X-HyllaHQ-Signature: t=<unix seconds>,v1=<hex>`,
  the HMAC-SHA256 of `<t>.<body>` with the webhook's secret. Receivers should compare it in constant
  time and refuse old timestamps.
- URLs must use https in production and may not point at loopback, private or link-local addresses
  (checked again when connecting, and redirects are not followed) unless
  `WEBHOOK_ALLOW_PRIVATE_NETWORKS=true`, which is the default outside production. Attempts are kept
  for `WEBHOOK_DELIVERY_RETENTION_DAYS`.

## Batches and serial items

HyllaHQ holds master data, not individual items: batches and serial numbers belong in the system that makes or moves
them. A GS1 Digital Link of a public passport channel may still have them,
`/api/public/dl/{workspace}/{channel}/01/{gtin}/10/{batch}/21/{serial}`. It leads to the passport page of the record, or
to the `target_template` of the channel, which can pass the batch and serial on to that system. Nothing is stored. Only
a record that itself holds a batch or serial, in the attributes the channel names, needs the link to have the same.

## Not in bulk yet

Deleting records, relations and categories have no bulk endpoints. Use the endpoints for one
record (`DELETE …/entities/{id}`, `…/relations`, `…/entities/{id}/categories`).

## Exports of matching records

`POST /api/workspaces/{workspace}/transfers/exports` exports every record, those in one `catalog`, or a
`selection`: an `entity_type_id` with either a `record_filter` (see [Record filters](#record-filters)) or the
`view_id` of a saved view. `catalog` and `selection` do not go together (400).

- The filter picks root records, and every variant of a match comes with it.
- The records are found when the job runs, and are those that whoever started it can read then. A saved view is
  read when the export starts, so later changes to it do not count.
- A view must be your own or shared (404 otherwise). An API token cannot use one (400).

## Releases to several channels

`/workspaces/{workspace}/releases` holds releases that go to targets of any channels. `POST` takes a `name`, the
`options` (timing, targets and the choices below) and either a `selection` or `copy_of`, the ID of a release to take
the products or criteria from. The channels and locales follow from the targets, and are listed under `channels`.

- `precheck`, `confirm`, `approve`, `cancel` and `retry` take the `revision` that was read; another one gives 409.
- `GET` on the collection takes a `channel`, for only the releases that include it.
- `POST …/preview/blockers` tells what a release would hold before it is made: the products, those that are not ready
  or not in the catalog of a channel, and the role that has to sign it off. It goes by the latest known readiness
  and saves nothing. The rules of the targets themselves are only checked by the pre-check.
- `GET …/{id}/precheck` lists what is left out, with its `channel` and `locale`; `kind=blocking` gives only what is
  held back, and `kind=other` the warnings and the products excluded by hand. The reason `outside_catalog` is for
  products that are not in the catalog of the channel.
- `GET …/{id}/changes` gives, by product, what differs from what each target held when the release was last checked
  or frozen. `recorded` is false for releases from before this was kept. `changed_products` of a release counts them,
  and `blocked_products` those with something that holds them back.
- `retry` sends targets that failed what was frozen for them: those in `targets`, or all that can be. A target that
  was sent something else since is refused (400).

A release under `…/channels/{channel}/releases` is the part for one channel and locale, and has its `release`: the
`id`, the `number` and how many `parts` it has. These paths go on working for a release with one part. Changes to one
with several give 409; use the path of the workspace for those.

## Changing the criteria of a release

`POST …/channels/{channel}/releases/{id}/precheck` checks a planned release again. With a `selection`, in the
form it has when a release is created, the release gets those records from then on. The entity type cannot change
(400). Without it the release keeps what it was made from, and goes on following a saved view.

## What a release does to its targets

The `publication` of a release, and the `options` of a new check, take three choices besides timing, targets and
exclusions. Each has a default, so existing requests keep working:

- `action`: `"send"` (the default) sends the products; `"remove"` takes them off the targets, and cannot be combined
  with the timing `after_reviews`.
- `send`: `"everything"` (the default), or `"changes"` for only the products that differ from what the target holds.
  Google Shopping, OpenAI and BMEcat targets get a complete file either way.
- `first_release`: `"selection"` (the default), or `"everything"` to send all the channel publishes to targets that
  hold nothing yet.

The rest of what a target holds is left as it is. After the check, each target gives the number of `records` of the
release that are sent, and how many are `unchanged`, `removed` and `held_after`; `complete` tells that the file holds
everything, and `first` that the target held nothing. A target with nothing to send has the status `unchanged`. For
`"remove"`, `records` and `removed` are both the number of records taken off.

When a target is sent another release first, a release that waits goes back to the state `checked` with the error
`target_changed`. Check it again, and then confirm it; it is captured, and signed off, once more.

## Locales and currencies of a channel

A channel in a catalog can follow the `locale_codes` and `currency_codes` of the catalog. Send `null` for either to
follow it, or a list to give the channel its own; an empty list is a list. Left out, a new channel follows its catalog
and an existing one keeps what it has. Only a channel in a catalog can follow, others get a 400. In responses
`locale_codes` and `currency_codes` are what applies, and `locales_from` and `currencies_from` (`catalog` or `channel`)
tell whose they are. Changing them with `PATCH …/catalogs/{catalog}` applies at once to the channels that follow.

## Channels that send part of their catalog

`criteria` of a channel holds a `record_filter` for each `entity_type_id` that has conditions, as that of a catalog
does, and null sends the whole catalog. A record is sent when it is in the catalog and its product meets the conditions
of its type; variants follow their product, and records of types without conditions are all sent. Conditions cannot ask
about readiness, and a 409 refuses those that lead back to the channel itself.

- `PATCH …/channels/{channel}` with `criteria` replaces the conditions, `null` takes them away, and left out they stay.
  They apply at once. Later changes to records are followed within a few minutes.
- `POST …/channel-criteria-preview` takes a `catalog_code` (null for the whole workspace) and `criteria`, and counts the
  records of those types `in_catalog` and `matching`, variants included.
- `GET …/channels/{channel}/problems` lists conditions that can no longer be used. The channel then goes on sending the
  products of that type that matched last.
- Products that are no longer sent are taken off the targets of the channel, as when they leave its catalog. In the
  readiness of a record `left_out_by` is `conditions`, and a release gives `outside_conditions` as the reason.

## Pausing a channel and delivering to all its targets

`POST …/channels/{channel}/pause` and `/resume` take no body and return the channel, whose `paused` tells since when
(`at`) and `by` whom, or is null. Doing it twice changes nothing. While a channel is paused:

- `POST …/deliveries/{id}/run` and `POST …/channels/{channel}/deliver` give 409.
- Scheduled deliveries end as `skipped` with the reason `paused`.
- Releases can be made, confirmed and signed off, but their targets in the channel stay `pending`.
- `GET …/channels/{channel}/waiting` counts what is sent on resume: `deliveries` of live data, `releases`, and
  `removals` of records.

`POST …/channels/{channel}/deliver` starts a delivery to every enabled target that takes live data. It returns the runs
in `started`, and in `left_out` the other targets with the `reason`: `disabled`, `follows_releases` or `in_progress`.
`GET …/channels/{channel}/runs` lists the deliveries to all targets, of every kind, newest first.
`GET …/channels/{channel}/current-releases` gives for each locale the release or rollback that was published last
(`live`) and the confirmed one to be sent next (`next`).

## The issues of a channel

- `GET /api/workspaces/{workspace}/channels/{channel}/issues` lists what holds back the records of a channel or
  warns about them, as `GET …/entities/{id}/readiness` does for one product. One item is an issue of a product, with
  the records it is sent that share it in `issue.entity_ids`. `severity`, `code` and `locale` limit it, and `counts`
  tells what the other choices of severity and code hold.
- It is worked out by the job server after each change. `pending` is how many products of the workspace wait for it.
- `GET …/issues/export` gives the same as CSV with a line for each record, up to 5,000. Above that,
  `POST …/issues/exports` starts a job; follow it at `…/issues/exports/{id}` and fetch `…/{id}/file` when it has
  succeeded.

## Release rollback

A published release is rolled back on all its channels at once, or on some of its targets or for some products.
That makes one new release with one reason, which is signed off once.

JSON and CSV targets have to opt in with `rollback: "track"`, as their receivers have to handle rollback files. Use
`"empty"` to confirm that the destination starts empty. Existing destinations start with unknown history. HyllaHQ
records what a successful release delivery sent and the preceding rows it can establish. An uncertain send
invalidates that baseline, unless the same is sent again and succeeds. Feeds (`google_xml`, `openai_jsonl` and
`bmecat_xml`) need no tracking: each release keeps what it replaced, and a rollback sends the complete file again.
Releases that a feed was sent before this was kept cannot be rolled back.

A delivery target follows either live data or releases. `follows` is set when the target is created: `"live"`
(the default) or `"releases"`, and cannot be changed afterwards. Create a target for releases with
`follows: "releases"`, in any format but `gdsn_xml`; a release cannot be sent to one that follows live data, and that one cannot be rolled back.
Targets from before this choice can have `follows: null` when it is not known which they are for. They get both, so
a delivery of live data can replace a release and invalidate the baseline, until `follows` is set once with an update.
`GET /workspaces/{workspace}/undecided-deliveries` lists them.

Post a selection to `/workspaces/{workspace}/releases/{id}/rollback/preview`. Omitted product and target IDs select
the whole release. The preview tells per channel and target what is restored and unpublished, what is left out and
why (`blocker`), and who has to sign it off. Post the same selection, the fingerprint of the preview, a reason, and a
client-generated UUID for `request_key` to `/rollback`. What is blocked is left out and the rest goes back; it is
refused when nothing is left. A stale preview returns HTTP 409. The new release tells which it undoes in
`rollback_of`, and `GET …/{id}/rollback` returns its frozen operations. Targets that fail do not stop the others, and
can be sent it again with `/retry`, unless they were sent something else since. The paths under
`/channels/{channel}/releases/{id}/rollback` do the same for one channel release.

Price and stock are not rolled back. A record that the target still holds keeps its `fast_path` fields, and in a feed
those that fill its price and availability, as they are when the rollback is sent. `keeps` lists them. A record that
the target no longer holds comes back with those it had.

A release that took products off, and a rollback, cannot be rolled back. Amazon and Merchant Center targets are left out
of a rollback with the blocker `not_supported`.

`GET /workspaces/{workspace}/releases/{id}/precheck?kind=refused` lists what the receivers refused when the release was
sent, or found wrong with it since.

Targets that opt in must handle files named `rollback-v1-<delivery-id>.json` or `.csv` as changes to their
feed. In JSON, the object contains `version` (1), `release_id`, `delivery_id`, and `operations`. Each operation
contains `operation`, `entity_id`, `level`, and `values`. In CSV, the columns are `operation`, `entity_id`,
`level`, and `values_json`, with the complete values object encoded as JSON. For a target that is sent [assets](channels.md#assets-in-files), a JSON operation also has
`assets`, and CSV has them as JSON in a column `assets_json` after it. A `restore`
operation replaces the values for that entity. An `unpublish` operation removes the entity and has null
level and values in JSON and empty cells in CSV. Process each delivery ID once. Ordinary release files keep
their existing format and represent upserts of their included rows for receivers that participate in rollback.
For file download targets, completion means HyllaHQ generated the file for the operator to apply.

## Product structured data

`GET /api/workspaces/{workspace}/channels/{channel}/products/{id}/structured-data?locale=en`
returns a JSON-LD document for the root record of a product page. Authenticate as for the channel
export. Use a channel with the product's catalog and the variant level the storefront sells. The
locale defaults to `*` (locale-independent values). Asking for an unknown root, one outside the
channel or caller's catalogs, or one with no exportable records returns 404.

Configure the channel's attribute mappings and templates using these field names.

| Target field                           | Value                                                                                                |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `name`                                 | Required product name, including a name for the root record                                          |
| `description`, `brand`                 | Text                                                                                                 |
| `sku`, `gtin`, `mpn`                   | Text identifiers. SKU defaults to the record ID                                                      |
| `url`                                  | The product's storefront URL                                                                         |
| `image`                                | An absolute HTTP(S) URL or a list of them                                                            |
| `color`, `size`, `material`, `pattern` | Text characteristics. Material can be a list and size can also be a number                           |
| `price`                                | A price attribute (amount and currency pairs), or text such as `29.90 EUR`                           |
| `availability`                         | `in_stock`, `out_of_stock`, `preorder`, `backorder` or another supported Schema.org availability URI |
| `condition`                            | `new`, `used`, `refurbished`, `damaged` or the corresponding Schema.org condition URI                |

Set `PUBLIC_APP_URL` on the API server to include absolute links to the product's public image
renditions when the channel has public images enabled. Explicitly mapped image URLs take
precedence. Locale fallbacks, overrides, channel currencies and the caller's access to values
apply as in the regular channel export. Missing names return 400. Absent or invalid optional
properties are omitted.

A standalone product can return the following markup.

```json
{
  "@context": "https://schema.org",
  "@type": "Product",
  "name": "Chair",
  "sku": "CH-1",
  "offers": [{ "@type": "Offer", "price": "29.90", "priceCurrency": "EUR" }]
}
```

For a tree whose channel syndicates variants, the root and exported products form a
`ProductGroup`. Map the axes to Schema.org field names such as `color` and `size` to fill
`variesBy`. Other mapped axes with readable scalar or text-list values become
`additionalProperty` entries. Use variant-specific SKUs and storefront URLs where available.

```json
{
  "@context": "https://schema.org",
  "@type": "ProductGroup",
  "name": "Chair",
  "productGroupID": "chair-id",
  "variesBy": ["https://schema.org/color"],
  "hasVariant": [
    { "@type": "Product", "name": "Red chair", "sku": "CH-R", "color": "Red" },
    { "@type": "Product", "name": "Blue chair", "sku": "CH-B", "color": "Blue" }
  ]
}
```

Embed the response on the corresponding storefront product page as an
`application/ld+json` script. Serialize the JSON safely for HTML (for example, replace literal
`<` in the serialized text with `\u003c`). The storefront controls the published page, including
which offers, URLs and variants it displays. For Google rich results, configure the additional
fields required for the intended [product search appearance](https://developers.google.com/search/docs/appearance/structured-data/product).

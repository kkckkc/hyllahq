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
- **Values** are addressed by attribute, locale and channel. `*` means "not localised" or "not
  channel specific", and it is never `null`.

## Authentication

Send `Authorization: Bearer <token>` with every request. The token is one of these:

- **An API token** (`hqt_…`). A token belongs to one workspace and carries a chosen subset of its
  owner's access, optionally limited to catalogs, locales and attribute groups. It never has more
  than its owner has now. Tokens cannot do what is meant for a person: account and token
  management, webhooks and service accounts.
  - **Personal tokens** are created by a user under Settings > API tokens (`/api/auth/tokens`).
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
`entity_type_id`. All filters given must match:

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

`GET …/entities/facets` takes the same filters and `facet_ids`, comma separated: `status`,
`family`, `category`, and ids of select, multi-select and yes/no attributes. Each facet lists its
values with the number of root records, counted with every filter but its own. Only ask for the
facets you show, as each is counted separately.

## Bulk endpoints

At most 500 records per call, and at most 10 000 values per write. Send more in several calls.

**Read.**

- `GET /api/workspaces/{workspace}/records` pages through records, roots and variants, in id order.
  It filters by `entity_type_id`, `family_ids`, `parent_id`, `status` and `catalog`. The `catalog`
  filter matches the root's membership, so it includes the root and its variants at any depth.
- With `root_matches=true` and an `entity_type_id`, the filters of the record search (see
  [Search and facets](#search-and-facets)) pick root records, and every variant of a match comes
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
`[{ "role": "gallery", "kinds": null }, { "role": "size_chart", "kinds": ["document"] }]`, or `null`
for every role. **A type created without `asset_roles` accepts no assets** until they are set with
`PATCH …/entity-types/{id}`. Linking in a role or with a kind of asset that the type does not accept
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

## Batches and serial items

A product or variant can hold lots: batches and serial items, kept apart from records so that any
number of them leaves the record list and search untouched. A lot has a `kind` (`batch` or
`serial`), a `code` that is unique per record and kind, `identifiers` (`system` and `id`, unique
per system), `values` and a `status` (`active` or `archived`). A serial item may name a batch of
the same record as its `parent_lot_id`. Which attributes a kind carries is set per kind under
`PUT …/lot-kinds/{kind}` as attribute groups, and values are written like record values, at `*`
for no locale or channel, but with one source and no proposals.

- `GET …/lots` pages through lots in id order (`after`, `limit` up to 500), filtered by
  `entity_id`, `kind`, `code` and `status`. A caller whose access is limited to catalogs must name
  the `entity_id`.
- `POST …/entities/{id}/lots`, `GET`, `PATCH` and `DELETE …/lots/{id}` work on one lot. A batch
  with serial items cannot be deleted. `GET …/entities/{id}/lot-counts` counts them per kind.
- `POST …/lots/bulk` takes `lots`, each with a `match` (by id, by `entity_id` with `kind` and
  `code`, or by identifier), an optional `create`, `status`, `identifiers` and `values`, and works
  like `…/records/bulk`: at most 500 lots and 10 000 values, each lot on its own, unchanged lots
  reported as such, and `dry_run` to check without saving. Lot changes are not in the audit log or
  the change feed yet.

A channel that publishes digital product passports can give each serial item one, with `serial_items` in
`PUT …/channels/{channel}/passport`. Its passport is served without signing in at
`/api/public/passport/{workspace}/{channel}/{record}/items/{item}` (JSON, and a page with `/page` after it): the data
of the record, with the values the item or its batch has instead.

- `GET …/channels/{channel}/passport/records/{record}/items` pages through the active serial items of a record in id
  order (`after`, `limit` up to 500), each with the `link` its QR code holds.
- `GET …/channels/{channel}/passport/qr/{record}/items/{item}` is one QR code as an SVG, and without the item a ZIP of
  up to 1000 with a `links.csv`. Follow the `Link` header with `rel="next"` for more.

A battery passport channel can register its serial items in the EU registry, see
[battery-passport.md](battery-passport.md#registration-in-the-eu-registry). Paths are under
`…/channels/{channel}/passport/registry`; all but the list need `schema.edit`.

- `PUT` sets the environment, registrant, client id and automatic mode. `GET` gives them with the public key, the state
  of the connection and the number of registrations per status. Private keys are never returned.
- `POST …/key` makes the next key, and `POST …/test` puts it in use when the registry accepts it.
- `POST …/registrations` registers `items` of a `record` (at most 500), all of a `record`, or with neither all of the
  channel. It answers 202: a job does the work, and `queued` is null when the job also has to find the items.
- `GET …/registrations` pages through the registrations of the records the caller may see, by `record` and `status`,
  each with its `problems`. The list of serial items above has the same in `registration`.

## Not in bulk yet

Deleting records, relations and categories have no bulk endpoints. Use the endpoints for one
record (`DELETE …/entities/{id}`, `…/relations`, `…/entities/{id}/categories`).

## Release rollback

Enable rollback tracking on a delivery target with `rollback: "track"`. Use `"empty"` to confirm that the
destination starts empty. Existing destinations start with unknown history. HyllaHQ records what a successful
release delivery sent and the preceding rows it can establish. An intervening live delivery or an uncertain
send invalidates that baseline. A target that tracks releases independently of live feeds can retain rollback
history across successive releases.

For a published release, post a selection to its `/rollback/preview` endpoint. Omitted product and target IDs
select the whole release. Post the same selection, preview fingerprint, reason, and a client-generated UUID
for `request_key` to `/rollback`. A stale preview returns HTTP 409. The new release can wait for the workspace
sign-off policy and exposes its frozen operations and delivery status.

Targets that opt in must handle files named `rollback-v1-<delivery-id>.json` or `.csv` as changes to their
feed. In JSON, the object contains `version` (1), `release_id`, `delivery_id`, and `operations`. Each operation
contains `operation`, `entity_id`, `level`, and `values`. In CSV, the columns are `operation`, `entity_id`,
`level`, and `values_json`, with the complete values object encoded as JSON in the last column. A `restore`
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

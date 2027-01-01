# Channels and publishing

## Channel transformations

A channel's export is reshaped per channel, in this order: prices are limited to its currencies,
measurements are converted to the `unit` of their mapping (rounded to `decimals`), values are
replaced by the `value_map` of the mapping (select, multi-select, boolean and text), and attributes
are renamed to their `target_field`. `templates` then fill further fields from those values:

```
{brand} {name}[ - {color}]
```

`{code}` inserts an attribute by its code, `[ ]` is left out when a value inside it is missing, and
`\` escapes `{ } [ ] \`. A select inserts the option's label unless it is mapped. A field with
nothing to hold is left out. `locale_value_maps` and `locale_templates` override the defaults in a
locale and in the locales that fall back to it.

An attribute without a `target_field` goes by its code in the export, and in JSON and CSV files without an
`output_template`. A dot in the code of a plugin's attribute becomes `_`. When the name is taken, by a name of the
channel, an older attribute or a fixed column such as `level`, a number is added: `color_2`. Settings of a delivery
target, such as `output_template`, `validation_rules` and `fast_path`, refer to such an attribute by its id.

## Links in files

A value that refers to a record or an asset is sent so that it can be used without a lookup, in the channel export
and in every JSON and CSV file:

|                             | JSON                                                     | A CSV cell                                               |
| --------------------------- | -------------------------------------------------------- | -------------------------------------------------------- |
| A record                    | `{ "id": "…", "name": "Oak chair", "identifier": "A1" }` | The name, or else the identifier or id                   |
| An image with a public link | `{ "id": "…", "url": "https://…" }`                      | The URL                                                  |
| Another asset               | `{ "id": "…" }`                                          | The id                                                   |
| Several                     | A list of these, in order                                | Joined by `\|`; `\` comes before a `\|` or `\` in a text |

- `name` is the title of the record in the language of the target or those it falls back to, for the channel. A variant
  without one has that of the record above it. `identifier` is its primary identifier. Either is left out when there is
  none.
- An image has a URL when the channel has [public image links](#google-shopping-feed) and a rendition, of which the first
  is used, its rights have not ended and `PUBLIC_APP_URL` is set. Documents and videos have none.
- A record that whoever the delivery runs as cannot see, and a record or asset that is gone, is left out. A field that
  has nothing left is left out too, and counts as empty for a rule that requires it. Other rules check the id.
- In an `output_template`, a `part` of the `source` takes one part: `id`, `name` or `identifier` of a record, `id` or
  `url` of an asset. Of several links it is a list, with `null`, or nothing in CSV, for one without that part.
- Another name, identifier or URL is a change of the records that link to it, where the target is sent that part.
- A release sends links as they were when it was captured. The URLs keep working until the channel turns public links
  off or the rights end.

Formats with set names, such as Google Shopping, are sent ids, except in a [template](#templates-in-a-layout).

## Assets in files

A JSON or CSV target can also send the assets on the Assets tab of each record, its own and those it inherits. Set
`assets` of the target to `links`; the default is `none`. Assets that the preview of the channel holds back are not
sent: hidden ones, those limited to other channels, those whose rights have ended and images that are not rendered yet.
An image that is replaced is therefore missing until it has been rendered, and is then sent as a change.

In JSON, each record has a list `assets` beside `values`, which is empty when there are none:

```json
{
  "id": "…",
  "kind": "image",
  "role": "main",
  "order": 1,
  "name": "chair.jpg",
  "alt": "Oak chair",
  "renditions": [{ "code": "web", "url": "https://…", "width": 2000, "height": 2000 }]
}
```

- They are in the order of the roles, and `order` counts from 1 in each role.
- `alt` is in the language of the target or those it falls back to, as far as whoever the delivery runs as may read them.
  It is left out when there is none.
- `renditions` has what the channel renders of an image. It is left out when the channel has no
  [public image links](#google-shopping-feed) or `PUBLIC_APP_URL` is not set. Videos and documents have none.

In CSV, each role that some record has assets in gets a column `asset_<role>`, and `asset_<role>_alt` when any has alt
text. A cell has the URL of the first rendition of an image, or else the name of the asset. Several are joined as
[links](#links-in-files) are. When a field has the name of such a column, the column gets a number, such as
`asset_main_2`.

With an `output_template`, its columns decide which assets there are, and `assets` only whether `url` is a link or the path
of an [uploaded file](#uploading-the-files-of-assets). A column can have a `source` of the type
`assets`, in which everything but the type is optional:

| Property       | Takes                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------- |
| `role`, `kind` | Only assets in this role, or of this kind                                                    |
| `first`        | `true` for one value, of the first asset, instead of a list                                  |
| `part`         | `url`, `name`, `alt` or `id`. Without it, the whole asset in JSON and its URL or name in CSV |
| `rendition`    | With the part `url`, the code of the rendition. The first one without it                     |

A change of the assets, their order, alt text or URLs is a change of the record, for targets that are sent it. Releases
and rollbacks send assets as they were captured. Price and stock updates and the channel export have none, and formats
with set names cannot send them.

### Uploading the files of assets

With `assets` as `files`, the files are uploaded before the data file, which refers to them by path. It is for JSON and
CSV targets that use `s3`, `sftp` or `local`, and needs no public image links. A target that is changed to another method
gets `links` instead.

The files go to `assets_folder`, which is below the folder of the data file and is `assets` by default. In place of a
`url`, each rendition has a `path` from the data file, and so does an asset that is sent as a file itself:

```json
{
  "id": "…",
  "kind": "document",
  "role": "manual",
  "order": 1,
  "name": "chair.pdf",
  "path": "assets/<asset id>-sv-<hash>.pdf"
}
```

- Images are sent as the renditions of the channel, or as the original when it has none. Videos and documents are
  uploaded when the channel sends them as files, and otherwise have only a name. A document goes in its version for the
  language of the target or those it falls back to, if there is one. Captions are not sent.
- Only what the data file refers to is uploaded: every rendition in JSON, the first in CSV, and those of its columns with
  an `output_template`.
- Names end with a hash, so a replaced image gets another path and its record is sent again. A file the target has
  already is not uploaded again. It is known for each target what it was uploaded, and where.
- A file is under its name only once it is complete.
- Assets whose rights have ended, and images that are not rendered yet, are left out. This is looked at again when a
  release or rollback is sent, which otherwise uploads the files as they were captured.
- Nothing is deleted at the receiver. Price and stock updates and removals upload nothing.

When one file cannot be uploaded, the records that refer to it are held back and reported as rejected with the code
`asset`. The next delivery tries them again. A release does not take them off the target. When the connection fails, or the
destination takes none of the files, no data file is sent, and the retry uploads only the rest.

A run tells how many files it uploaded (`assets_uploaded`, `assets_bytes`), how many were there already
(`assets_skipped`) and how many failed (`assets_failed`). `POST …/deliveries/{id}/run` with `upload_assets: true` uploads
all files of what the target holds again and sends no data. It also works for targets that follow releases.

An upload that takes longer than a job may run [goes on in another attempt](jobs.md). One file has to fit in
`JOB_SERVER_JOB_TIMEOUT_MS`, so raise that for very large videos or a slow connection.

## Lists in templates

Templates can also read lists, here and in rules:

| Placeholder                         | Inserts                                                 |
| ----------------------------------- | ------------------------------------------------------- |
| `{materials[0]}`                    | One option of a multi-select, counted from 0            |
| `{features[0].name}`                | One cell of a table: the column `name` of the first row |
| `{join(materials, use_cases, " ")}` | All values, with the separator between them             |
| `{join(features[*].name, ", ")}`    | A whole column of a table                               |

A join leaves out empty values and repeats, ignoring case, and is only missing when nothing is left. An
option or row that is not there counts as a missing value. `\"` and `\\` escape in a separator. An optional
`limit`, such as `{ "max": 250, "unit": "bytes" }`, cuts the finished text after a whole word; `characters`
are counted as `max_length` of an attribute counts them, and `bytes` as UTF-8.

## Files of delivery targets

A delivery target can have an `output_template`, a list of columns for a CSV or JSON file without a
dedicated connector. Each has a `name` and a `source`: a `field` of the shaped export, `entity_id`,
`level`, `category_id`, `category_path`, a fixed `text` or a [`template`](#templates-in-a-layout). In JSON, `price.current` makes a nested object. Rollback files keep their
own envelope, and only the fields, templates and texts shape their `values`.

### Templates in a layout

A column of any format with a layout can be a text of several fields:

```json
{
  "name": "title",
  "source": {
    "type": "template",
    "template": "{brand} {\"Item name\"}[ - {color}]",
    "limit": { "max": 150, "unit": "characters" }
  }
}
```

The syntax is that of the templates of a channel, with lists, tables, joins and `limit`. What differs is that it reads the
**fields of the channel**, after the channel has converted, mapped and composed them, and not the attributes:

- A field goes by its name in the channel. One that is not a plain word is quoted, with `\` before a `"` or `\` in it:
  `{"Item name"}`, `{"size[eu]"[0].width}`, `{join("Item name", color, ", ")}`. An attribute that the channel has not named
  is read by its id, which the page of the target shows as its name.
- A select or multi-select that the channel does not map inserts the labels of its options.
- A link inserts the name of the record, or else its identifier, or the URL of the image, also in formats that are sent
  ids otherwise. One with neither counts as missing; an id is never inserted.
- A column whose text is empty is left out, or empty in CSV. A rule can be about the text of the column, by its name and
  `"of": "column"`: `{ "field": "title", "of": "column", "required": true }`.
- The column counts as a source for an attribute that the format requires, unless the channel has none of the fields that
  it reads.
- A template follows a field that gets another name. When a field is gone it counts as missing, and the column is marked.
- A record is sent again when the text of the column changes, also by the label of an option or the name of a linked
  record. Releases and rollbacks use the labels and links as they were captured.

`POST /workspaces/{workspace}/channels/{channel}/column-preview` shows what a template makes of a few records.

Use a templated field of the **channel** for a text that more than one target or the channel export needs, or that differs
by language. Use a template on the **target** for what only that receiver wants, such as the title of a shopping feed:
it adds no field to the export and to the targets without a layout.

### Formats with attribute names of their own

Google Shopping, Google Merchant Center, OpenAI, BMEcat and GDSN targets only send attributes that the format
knows. Without an `output_template`, those are the fields of the channel with the same names. The page of the target
always shows a table of the attributes that the format requires, those that only some products need, with when they
do, and those that HyllaHQ fills in, such as the id and the main image. The others are added and removed. It tells
how many required attributes have no source, as does the last step of making a target.

In a template of these formats, a `source` can be `automatic`: the field of the channel with the name of the column, or
else what HyllaHQ fills in. Saving the table stores it for each attribute shown that nobody chose a source for, so that
such an attribute is sent once a field of the channel gets its name. Other fields that get a name of the format are
only suggested once a layout is saved. When the field that an `automatic` column takes gets another name, the column
follows it. JSON and CSV targets refuse `automatic`.

What each format requires is listed in `packages/api-types/src/formatAttributes.ts`, and where its attributes get their
values from is told by `formatSources.ts` beside it. The UI and the checks at delivery share both.

`missing_sources` of a target names the attributes that every product needs and that nothing is sent for. The target can
be saved with them, but until there are none:

- It is sent no live data: `run` answers 400 with the names in `data.missing_sources`, and `deliver` leaves it out with
  the reason `missing_sources`.
- Automatic updates cannot be turned on or resumed, with the same error.
- The pre-check of a release tells it once for the target (`problem`), which is not sent the release. The other targets
  are. A release that is ready already is sent, as long as its frozen products have the values.

A target that is automatic already stays so when it loses a source, by a change to the channel or to its own layout. Its
scheduled deliveries then fail with the reason `missing_sources`. A product whose value is empty is held back on its own,
as are those that lack what only some products need. Rollbacks and removals are always sent.

A delivery target follows either live data or releases (`follows`), so that a scheduled delivery never
replaces what a release sent. It is chosen when the target is made and cannot be changed; through the API it
is `live` unless `releases` is given. Only a target that follows live data can be kept up to date on a schedule. GDSN
targets always follow live data. To have an Amazon or Merchant Center target that follows live data follow releases,
disable or delete it and make a new one for the same account, so that two targets do not send the same products. Price and stock updates, and taking off archived records,
apply to both kinds.

A release goes to targets of one or more channels, and is frozen for all of them at the same moment, with one
sign-off. What the catalog or the conditions of a channel leave out is counted apart from what is blocked, as there is
nothing to mend. Targets that failed can be sent it again, and a new release can be made from an existing one. It
sends its products or takes them off its targets, and leaves the rest of what each target holds. It
sends everything in it, or only the products that changed in what the target receives; complete files (Google
Shopping, OpenAI and BMEcat) always hold everything. A target that holds nothing yet can be sent all the
channel publishes. When another release reaches a target first, a release that waits has to be checked and
confirmed again. The Releases page lists the releases of all channels; each shows what is held back and what changes
on every target, and a new one is previewed before it is made. Existing targets that have had both, or neither, are listed on the Channels page until
an administrator chooses. See [Deliveries and releases](data-model.md#deliveries-and-releases-701).

## Price and stock updates

A JSON or CSV delivery target that uses `http`, `s3`, `sftp` or `local` can have a `fast_path`, so that volatile
values reach the channel without a full export:

```json
{ "fast_path": { "fields": ["price", "stock"], "key_fields": ["sku"] } }
```

`fields` and `key_fields` are fields of the shaped export, by the id of an attribute that the channel has not named.
The file has the same names as a full delivery. With an `output_template`, they must be in
it; for `fields`, a template that reads them is enough. Every 5 minutes the job server compares `fields` with what the target was last sent, and sends the
records that differ as `update-v1-<delivery id>.json`:

```json
{
  "version": 1,
  "delivery_id": "…",
  "operations": [
    {
      "operation": "update",
      "entity_id": "…",
      "values": { "sku": "A1", "price": null, "stock": 4 }
    }
  ]
}
```

In CSV the columns are `operation`, `entity_id` and the fields. A changed record always carries all of
the fields, `null` or empty when it has no value, so the same update can be applied twice.

- A column with a template that reads one of `fields` is sent along, under its own name. Its text has the new values of
  `fields`, and the other values as the target was last sent them.
- Updates start after the first full delivery or release to the target, and again after its
  destination, locale, format or layout changes.
- Only records the target holds are updated. New records come with the next full delivery, and archived
  ones are taken off by a delisting.
- Nothing is sent, and no delivery is recorded, when nothing changed. A failed update is sent again by
  the next run.
- A full delivery or release underway to the same target holds updates back until it is done, and the
  job server needs a free slot (`JOB_SERVER_MAX_CONCURRENCY`). Keep both in mind to stay within 15 minutes.
- A rollback leaves the fields of the fast path as the target holds them.

An Amazon target can have a `fast_path` too, with its `price_field`, its `stock_field` or both as
`fields` and no `key_fields`. It patches the listings instead of sending a file; see "Amazon listings".

## Sending only changes

A JSON or CSV delivery target that follows live data and uses `http`, `s3`, `sftp` or `local` can have `send: "changes"`
instead of `everything`. It is sent everything once, and then only the records that are new, changed or gone since,
also when it is delivered to by hand. It cannot have a `fast_path`.

```json
{
  "version": 1,
  "delivery_id": "…",
  "type": "changes",
  "created_at": "2026-03-04T05:06:07.089Z",
  "operations": [
    { "operation": "upsert", "entity_id": "…", "record": { "…": "…" } },
    { "operation": "unpublish", "entity_id": "…", "redirect_url": null }
  ]
}
```

`type` is `full` or `changes`. `record` is the whole record, as the target would get it otherwise: in its own layout, or
as in the export. In CSV the columns are `delivery` (the type), `operation`, `entity_id` and `redirect_url`, and then
those of the layout, which are empty for `unpublish`. The columns of a CSV layout cannot have these names, apart from an
`entity_id` that holds the id of the record. A field of the channel with such a name gets a number after it, as
`operation_2`.

Files are named `full-v1-<time>-<delivery id>` and `changes-v1-<time>-<delivery id>`, with the time in UTC to the
millisecond, so that they sort in the order they were made. A receiver is to:

- Apply files in that order, each once by its `delivery_id`. Applying one again does no harm.
- Replace all it has by a `full` file. A CSV file of the kind with only a header means that there is nothing.
- Replace the whole record by an `upsert`. A field or column that is missing has no value.
- Ignore an `unpublish` of a record it does not have.

What to send is worked out against what the target holds, in the form it receives it: a change of a value that is not in
its layout sends nothing, while another name or URL of something it links to does. Records that break a rule are held
back, and the target keeps what it has of them. Without changes nothing is sent, also with `run_unchanged`. When a
delivery fails, its records are in the next one, as the receiver may have taken the file. Archiving with `when: "now"`
sends the removal at once, in a file of its own.

Everything is sent again when:

- the method, address, format, locale or columns of the target change, or it is switched to sending only changes
- a field gets another name in the channel and the target has no columns of its own
- someone asks for it, with **Send everything again** or `everything: true` when it is delivered to
- its schedule for full deliveries says so

Until such a delivery has arrived, the next one is a full one too.

A target that is kept up to date by itself can have a schedule for full deliveries, `live.full_recurrence`, so that a
receiver that missed something is put right without anyone noticing. It is off by default, and refused for targets that
are sent everything each time. Everything is sent then, even if nothing changed, and later changes are counted from
there. When both schedules are due, only the full delivery is sent. One that comes due while another delivery is
underway is sent once that one ends. `live.next_full_run_at` tells when the next one is.

## Keeping delivery targets up to date

A delivery target that follows live data can be kept up to date by itself. That is a setting of the target, `live`, in
`/api/workspaces/{workspace}/channels/{channel}/deliveries`: which products (`selection`: a `record_filter`, a followed
`view_id`, or null for everything), how often (`recurrence`), and what becomes of those that no longer match
(`when_unmatched`). With `live: null` it is only delivered to by hand. It runs on a schedule named `live-delivery:<id>`
with the job type `live-delivery.run`, and full deliveries of a target that is sent only changes on one named
`live-delivery-full:<id>`. `enabled: false` pauses the target and its schedules.

The criteria only narrow what the channel publishes. They also apply when the target is delivered to by hand.
`…/deliveries/preview` counts what they match before they are saved. What came of each run is in the runs of the target:

| Situation                                              | Outcome                                           |
| ------------------------------------------------------ | ------------------------------------------------- |
| It would be sent something else than it holds          | Sent                                              |
| It holds the same already                              | Skipped, unless `run_unchanged`                   |
| The last delivery failed, or refused records at Google | Sent                                              |
| Nothing matches                                        | Skipped; the target keeps what it holds           |
| Some of what it holds no longer matches                | Taken off, unless `when_unmatched` is `keep`      |
| A delivery to it is already underway                   | Skipped; during a price and stock update it waits |
| The same, when a scheduled full delivery is due        | Sent once the other delivery ends                 |
| A scheduled full delivery is due at the same time      | Only the full delivery is sent                    |
| The view is gone, or the criteria cannot be used       | Failed, with the reason; it keeps what it holds   |
| Its channel is paused                                  | Skipped; sent once when the channel is resumed    |
| The owner may no longer publish                        | The schedule is paused until someone resumes it   |

A Merchant Center target is also sent unchanged products when the oldest were last sent a week ago, as Google drops
products that are not refreshed. The owner and those who watch the channel are told on the first run and
when the outcome differs from the run before.

## Pausing a channel

`POST /api/workspaces/{workspace}/channels/{channel}/pause` has nothing sent to any target of the channel until
`…/resume`: no scheduled deliveries, price and stock updates, releases, rollbacks or removals of archived records. A
delivery that is running finishes. On resume live data is sent once, as it is then, and the releases that waited are
sent, oldest first. What others fetch, such as exports and product passports, is not affected.

## Recurring publications

A recurring definition (`/api/workspaces/{workspace}/recurring`) makes versions of a workspace publication on a
schedule named `recurring:<id>` with the job type `recurring.run`. A run is skipped when nothing matches, or when
nothing changed since the last version unless `run_unchanged`, and fails with a reason when the view is gone, too many
records match or the other workspace has disconnected.

The schedules of targets and recurring publications act as their owner: whoever saved them last, or resumed them after
the owner lost access. Setting them therefore needs a signed-in user, not an API token. Saving something else of a
target leaves its schedule and owner as they are. Times are stored
in UTC, so the local time moves by an hour when the clocks change.

## Channel signals

A channel or connector reports how records do with
`POST /api/workspaces/{workspace}/channels/{channel}/signals`, up to 1000 at a time. It needs the
capability to edit the schema.

```json
{
  "signals": [
    { "entity_id": "…", "locale": "sv-SE", "date": "2026-03-01", "kind": "rating", "value": 4.5 },
    {
      "identifier": { "system": "gtin", "id": "7350000000000" },
      "date": "2026-03-01",
      "kind": "listing_status",
      "value": "live"
    }
  ]
}
```

| Kind             | Value                                         |
| ---------------- | --------------------------------------------- |
| `listing_status` | `live`, `inactive`, `suppressed` or `missing` |
| `rating`         | 0 to 5                                        |
| `review_count`   | A whole number, 0 or more                     |
| `search_rank`    | A whole number, 1 or more                     |
| `return_rate`    | The share of sales returned, 0 to 1           |
| `content_score`  | 0 to 100                                      |

`locale` is the market; leave it out for the whole channel. There is one value per record, channel,
locale, kind and date, so sending a feed again replaces what it sent before. Signals that match no
record are listed under `unmatched` in the response and are not stored; an invalid value or an
unknown locale refuses the whole request. `GET /api/workspaces/{workspace}/entities/{id}/signals`
reads the history of a record.

Signals are deleted by a job when their date is more than `SIGNAL_RETENTION_DAYS` (default 730) old.

## Google Shopping feed

A delivery target of the format `google_xml` writes a Google Merchant Center product feed (RSS 2.0).

1. Name the values as Google's product data specification does (`title`, `description`, `link`,
   `availability`, `price`, `brand`, `gtin`, …), with the channel's attribute mappings and templates
   or with the target's `output_template`. Other names are left out. In a layout, dots nest
   (`shipping.country`, `shipping.price`). A value map turns your stock values into `in_stock`,
   `out_of_stock`, `preorder` or `backorder`, and a template such as
   `https://shop.example.com/p/{sku}` makes the `link`.
2. For images, turn on public image links in the channel's asset settings and add a rendition of at
   least 500 × 500 px in JPG, PNG or WebP; the first one is linked to. Set `PUBLIC_APP_URL` for the
   job server, to an address Google can reach. Anyone with a link can view the image.
3. Deliver by SFTP to the address Merchant Center gives you, or by any other method. The file is
   named `<channel>[-<locale>].xml` every time; register that name in Merchant Center.

`id` (the record id), `item_group_id` (the root of a variant) and the image links are filled in
unless you provide them. Records Google would refuse are held back and reported: missing required
values, too long texts, unknown `availability` or `condition`, or a price that is not one amount in
one currency. `brand`, `gtin` and `mpn` are not checked, as Google's demand for them depends on the
product.

Google replaces its products with those in the file, so the file is always complete. A release updates
its own products in it and leaves the others as they were released before; products come out when a
release takes them off, or when they are archived. Rolling a release back sends the
file again with what it held before, but with the price and availability it holds now. The image links
of a release keep working when the images are rendered again: the earlier files are kept while a target,
what it can be rolled back to or a waiting release links to them.

To push the products straight to Merchant Center instead of a file, use the method and format
`google_merchant`; see [Google Merchant API](agent-feeds.md#google-merchant-api).

## Amazon listings

A delivery target with the method `amazon` and the format `amazon_listings` lists what a channel
exports on Amazon, through the Listings Items API of the Selling Partner API. It has not been run
against Amazon itself yet, only against a stand-in built from the API models Amazon publishes; see
"Checking the connector against Amazon" below.

1. Register an SP-API application with the Product Listing role, authorise it for your seller
   account, and note the client id, client secret and refresh token. `AI_ENCRYPTION_KEY` must be set
   to store them.
2. Under Categories, import the Amazon browse tree and map your categories to it, and link it to the
   channel in the `classification` role. For variations, set the channel's variant level so that it
   exports variants.
3. Add the target with the marketplace and seller id, and choose which export fields hold the SKU
   (the record id if none), price and stock. Save it, open it again, and search for product types.
   For each, choose the browse nodes that take it (none makes it the default), a variation theme, and
   how its attributes are filled. Nested attributes are written with dots (`item_dimensions.length`).
   Values are named and converted by the channel's mappings, so map yours to what Amazon accepts.
4. For images, turn on public image links as for the Google Shopping feed, and set `PUBLIC_APP_URL`.

Each delivery validates the listings against the product type schema (fetched from Amazon and kept
for a day), sends those that are new or changed, and patches price and stock when only they changed.
A family with a variation theme
is listed as a parent, without price or stock, and its variants. Archived records are deleted from
Amazon; a record that only leaves the channel's catalog is not.

To keep price and stock current, turn on [price and stock updates](#price-and-stock-updates) and run
the full delivery less often, such as once a day. Every 5 minutes the products that changed are looked
at, and the chosen price and stock of their listings are patched, up to 500 listings at a time; the next
run goes on with the rest. New listings, other changes, and a price or stock that was removed wait for
the full delivery, as does a listing whose content Amazon refused.

Every 15 minutes Amazon is asked about up to 200 listings per target, those not asked about for
longest first. Errors become rejections of the channel on the attribute they concern, warnings show
with the record's Amazon status, and each answer is stored as a `listing_status` signal. Errors
are also in the report of the delivery that sent the listing last.

A target can follow releases. The pre-check holds back what Amazon's schemas do not take, and a SKU that
the target already lists another record by. Amazon is asked for a schema that is a day old, and the old one is used
when it does not answer. The release freezes the variants and the product above them, and what it froze is
sent. A listing that Amazon has keeps the price and stock that updates have sent, if they are turned on;
a new one starts with those of the release. What Amazon refuses or finds later is listed on the release. Rollback
is not available for Amazon targets.

Requests are limited to 5 a second, and a job to `JOB_SERVER_JOB_TIMEOUT_MS` (10 minutes, about
3,000 listings). A larger first delivery continues where it stopped when it is retried or run again.

### Checking the connector against Amazon

Two commands compare the connector with Amazon itself. Neither changes a listing.

- `pnpm amazon:verify sandbox` makes every request the connector can make to Amazon's static sandbox,
  and tells which answers were not as expected. Register a sandbox application in the Solution
  Provider Portal, create a token for it, and set `AMAZON_SANDBOX_CLIENT_ID`,
  `AMAZON_SANDBOX_CLIENT_SECRET` and `AMAZON_SANDBOX_REFRESH_TOKEN` in `packages/server/.env`. The
  sandbox gives set answers, so this checks signing in and the shapes, not the content of listings.
- `pnpm amazon:verify preview --target <id>` builds the listings of an Amazon target as a delivery
  does, and has Amazon validate them with the seller's credential in validation preview mode. It
  prints what the connector holds back and what Amazon says about the rest. `--sku` picks one
  listing and `--limit` how many (20). A variant may be refused only because its parent is not on
  Amazon yet. Patches, deletions and what becomes of an accepted listing are not covered.

`--record <dir>` stores Amazon's answers as JSON. They can hold seller data, so choose a directory
outside the repository.

## AI shopping agent feeds

A delivery target of the format `openai_jsonl` writes an OpenAI product feed, and the Google Shopping
feed takes the attributes of the Universal Commerce Protocol. See [Feeds for AI shopping agents](agent-feeds.md)
for the protocol versions, the fields and how to send the files.

## BMEcat catalogs

A delivery target of the format `bmecat_xml` writes a BMEcat 2005 catalog (`T_NEW_CATALOG`), one
`ARTICLE` per exported record, and always writes the complete catalog like the other feeds.
Name the fields of the layout as BMEcat does: `supplier_aid` (up to 32 characters),
`description_short` (up to 80), `description_long`, `ean`, `manufacturer_name`, `order_unit` (a UN/ECE
unit code such as `C62` or `MTR`), `price_amount` and `price_currency` (or `price` as an amount and a
currency), `keyword` and the others in `BMECAT_FEED_ATTRIBUTES`. Records that lack `supplier_aid`,
`description_short`, `order_unit` or a price, or break a limit, are held back and reported. Public image
links become `MIME_INFO`.

The ETIM classification comes by itself: link an ETIM tree to the channel in the `classification` role,
and each record is written with its class (`REFERENCE_FEATURE_GROUP_ID`) and the features of its
`etim_ef…` attributes (units as UN/ECE codes, value codes as `EV…`), whatever the layout holds. A record with
features but no class is held back.

## GDSN data pools

A delivery target of the format `gdsn_xml` sends product data to trading partners through a GDSN data
pool, as GS1 XML 3.1. It needs the GLN of the information provider and of the data pool and the target
market (a three digit ISO 3166 code); optionally recipient GLNs, further locales and a packaging
hierarchy.

1. Name the values as GDSN does: `gtin`, `brand_name`, `functional_name` and `description_short` (up
   to 35 characters), `description`, `trade_item_unit_descriptor` (`BASE_UNIT_OR_EACH`, `CASE`,
   `PALLET`…), `is_consumer_unit` and the other unit flags, `net_content`, `gross_weight`,
   `net_weight`, `height`, `width`, `depth` (measurements), `country_of_origin` (three digit code) and
   `effective_date`. The GPC brick is that of a GPC tree the channel has in the `classification` role,
   or a `gpc_brick` value.
2. For cases and pallets, choose a relation type that goes from a package to what it holds and has a
   whole number field with the count. A package with a missing or invalid child is held back.
3. Each delivery sends a `catalogueItemNotification` with the hierarchies that hold a new, changed or
   rejected item (`ADD` until the pool has accepted it, then `CHANGE_BY_REFRESH`), and with recipients
   a `catalogueItemPublication`. Archiving a record sends it with a discontinued date. The file method
   gives both messages in a ZIP.
4. Upload the answers (GS1 response or catalogue item confirmation) on the target, or with `POST
   /channels/{channel}/deliveries/{id}/responses`. An SFTP target can instead name a response
   directory, which the job server reads every 15 minutes, moving files to `processed/` or `failed/`.
   Rejected items show on the record's Readiness tab.

Releases and rollback are not supported for GDSN targets, and AS2 is not. Data pools differ in what
they require beyond the standard, and the messages have not been certified with any.

For category mappings and taxonomy updates, see [Imported taxonomies](catalog.md#imported-taxonomies).

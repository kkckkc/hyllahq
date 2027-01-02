# Import and export

`/api/workspaces/{workspace}/transfers` imports and exports attribute values as CSV, as jobs of the
job server (`import.csv-values`, `export.csv-values`). The History of Import & export in the web app, and its Background jobs page, follow them.

- Uploaded and exported files are stored in the database in 1 MiB parts. Uploads are limited to
  `IMPORT_MAX_FILE_BYTES` (default 50 MiB); files no job took are deleted after a day.
- An import matches rows to existing records by an external identifier and writes values with the
  source `import`, so values set by hand win. Empty cells and unchanged values are skipped. Rows for
  unknown records, values that are not valid and values the user may not change become record
  errors; the rest of the row still applies.
- `/api/workspaces/{workspace}/import-sources` saves the mapping of an upstream system (managing
  them needs `schema.edit`). An import with `source_id` uses it and writes values as
  `import:<code>`. Its columns can translate upstream codes to options (`value_map`), name
  references by an identifier system (`reference_system`), and create records for unknown
  identifiers (`create`). An empty cell removes the source's own value (`clear_empty`).
- BMEcat: `POST /api/workspaces/{workspace}/transfers/imports/bmecat` (multipart: `source_id`, `file`)
  imports a BMEcat 2005 catalog (`T_NEW_CATALOG` or `T_UPDATE_PRODUCTS`; articles marked `delete` are
  skipped) as an import of the source, one record per article. The source's columns name fields of an
  article: `supplier_aid`, `description_short`, `description_long`, `ean`, `manufacturer_name`,
  `manufacturer_type_descr`, `order_unit`, `price_amount`, `price_currency`, `keyword`, `image_url`,
  `document_url` and the like. An ETIM classification is added to the mapping by itself: `etim_category`
  places the record in its class of the ETIM tree and gives it the family of the class, and each feature
  (`EF000001`, with `:from` and `:to` for ranges) fills the attribute that activating the class made.
  Units are read as UN/ECE codes (MMT, KGM, CEL…). The response lists the features that have no attribute
  yet (`skipped_features`); activate their classes and import again.
- Delta sync: the hash of each applied row is kept per source and identifier
  (`import_fingerprint`), so a row unchanged since the last import is skipped and counted as
  `unchanged`; a changed mapping or `reapply: true` applies every row again. Rows with errors are
  not remembered, so they are tried again.
- Conflicts: an import that changes a value to something other than the value set by hand at the
  same place raises a conflict (`value_conflict`). `/api/workspaces/{workspace}/conflicts` lists
  them (filter by `job` for one import), and `POST …/conflicts/{id}/resolve` accepts the upstream
  value, rejects it (it stays rejected until upstream sends a different one) or dismisses it.
  Resolving needs `data.edit` on the value.
- A failed or cancelled run can be resumed and continues from its last checkpoint. Its record
  errors, error report and file are for the user who started it and workspace administrators.

See [Channels and publishing](channels.md) for channel exports and deliveries.

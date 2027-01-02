# AI suggestions

AI output is never applied directly: it is stored as a proposal, and a person accepts or rejects it.

## Providers

The built-in provider `llm` asks a language model. It writes text, rich text, number, measurement, yes/no, select
and multi-select values. Plugins add their own providers (see [plugins](plugins.md#ai-providers));
their codes have a dot, so the two never clash. Workspaces can also install an AI provider as a sandboxed
bundle (see [plugins](plugins.md#external-sandboxed-connectors)), which is offered as `sandbox.<code>`, reports
the tokens and cost of its calls, and can stream a suggestion to the editor.

## Configuration

Each workspace is configured under Settings → AI (`/api/workspaces/{workspace}/ai/config`, for those
who manage members, not for API tokens). Settings the workspace leaves out come from the
installation:

| Variable                    | Default               | Meaning                                                         |
| --------------------------- | --------------------- | --------------------------------------------------------------- |
| `AI_ENCRYPTION_KEY`         | none                  | At least 32 characters; needed for workspaces to store API keys |
| `AI_ENCRYPTION_SALT`        | `hyllahq-ai`          | Salt of the key derivation                                      |
| `OPENAI_API_KEY`            | none                  | Used by workspaces without a key of their own                   |
| `OPENAI_MODEL`              | `gpt-4o`              |                                                                 |
| `OPENAI_BASE_URL`           | OpenAI                | An OpenAI-compatible endpoint for the installation key          |
| `OPENROUTER_API_KEY`        | none                  | As above, for OpenRouter                                        |
| `OPENROUTER_MODEL`          | `openrouter/auto`     |                                                                 |
| `AI_ALLOW_PRIVATE_NETWORKS` | `false` in production | Lets a workspace's base URL point at a private address          |
| `AI_TIMEOUT_MS`             | `60000`               | How long a suggestion may take                                  |

The installation key is only ever sent to the installation's base URL: a workspace that sets a base
URL needs a key of its own, and must enter it again when the base URL or provider changes. Keys are
encrypted with AES-256-GCM. Changing `AI_ENCRYPTION_KEY` makes stored keys unreadable, and they have
to be entered again.

For development, `pnpm bootstrap` can store these settings in the demo workspace from the `DEMO_AI_*`
values of `packages/server/.env.bootstrap` (see [Bootstrap and demo data](development.md#bootstrap-and-demo-data)).

The `openai` provider uses the Chat Completions API, which most compatible servers implement. To use
a model on your own network, such as Ollama, set its base URL and allow private networks.

What is sent to the model: the attribute's definition, the locale and channel, the values of the
record that the user asking may read, their instructions and the workspace's instructions.

## Proposals

A proposal is kept in `ai_proposal` with its value, model, input, who asked and who decided. A
provider has at most one open proposal per value; asking again replaces it.

Accepting writes the value with the source `ai:<provider>`, under the attribute's [ownership
policy](data-model.md#ownership-10):

- A value set by hand, or accepted from another provider, that would still be shown is set aside.
- A rule or import with precedence stands, and the proposal is refused.
- If the record shows something else than when the value was proposed, accepting is refused unless
  `overwrite_stale` is given.

An `ai:` source is not an upstream source: it raises no [conflicts](data-model.md#conflict-review-14).

`GET .../ai/proposals` lists what the caller may read, and `POST .../ai/proposals/review` accepts or
rejects up to 100 at once, each on its own.

## Content generation

Under Channels, configure **Content generation** with a tone of voice and targets for titles,
descriptions and bullet points. Each configured target has a character limit; bullet points also
have a maximum count and a character limit per point. Targets reference attribute codes and must
be localizable and channel-scoped. Titles and descriptions use text or rich text; bullet points
use rich text. These settings are included in model export and import.

On a record's Content tab or in the catalog selection toolbar, choose **Generate content**, a
channel and one of its enabled locales, the content types, and optional additional instructions.
By default only values missing at that locale and channel are generated; switch this off to
regenerate existing content. The built-in AI provider receives readable product facts and the
channel's settings. Generated output exceeding a channel or attribute limit is reported as an error.

`POST .../ai/generate-content` takes a bulk `selection`, `channel`, `locale`, `kinds` (`title`,
`description`, `bullets`), `instructions` and `missing_only`. It starts a `bulk.ai_generate_content`
job, including for a single record. The Background jobs page reports progress and field errors. The valid
proposals go through the existing AI suggestions review workflow, with the prompt and model stored
as provenance. Cancel and resume continue from the last committed batch of records.

### Filling empty values

The **AI fill empty cells** tab of the Bulk action dialog runs the same job for the empty values of a
selection. It counts them per content type, and generates a few as a sample before anything is
started. Only the selected records are filled, not their variants.

- `fill` on `POST .../ai/generate-content` starts such a run: existing values and those with an open AI
  suggestion are left out, whatever `missing_only` says. With `fill.keep_fallbacks`, a value shown
  through a fallback or from a parent also counts as existing. The job covers only the records
  with something to fill, and the request is refused when there are none. A value that is typed or suggested
  while the job waits is left alone.
- `POST .../ai/generate-content/count` takes `selection`, `channel`, `locale` and `keep_fallbacks`, and
  counts the values that are `empty`, `awaiting_review` or `unavailable` per content type.
- `POST .../ai/generate-content/sample` also takes `kinds` and `offset`, and generates up to three values
  without storing them. Pass `next_offset` as the `offset` of the next call to sample other records.

## Extraction from files

The built-in provider can also read the files of a record (#53); plugin providers cannot, and
`GET .../ai/status` tells which can (`extracts`). Images need a model that reads images.

- `POST .../entities/{id}/ai/extract` reads the images and PDF documents the record has, inherited
  ones included and hidden ones not, documents first and at most five. `locale` says where
  localizable values are written and which language version of a document is read, `attribute_ids`
  and `missing_only` (default) which attributes are filled. Channel-specific values are not written.
- `POST .../ai/extract` does the same for a selection of records, in a job of type `bulk.ai_extract`.
- The model is asked once per file, only for what the files before did not tell, so each value has
  one source. The proposal keeps the file and a short quote (`source`), also after it is accepted.
- The text of a PDF is extracted on the server (at most 50 pages and 60 000 characters). When
  no text is found, a valid PDF of at most 50 pages is sent to OpenAI's PDF-capable models or to
  OpenRouter, which uses native PDF processing or managed OCR. OpenRouter's OCR may incur a separate
  charge. Custom OpenAI-compatible endpoints use the extracted text and report a limitation for
  scans. Images are sent as JPEG of at most 2048 px. Files over 20 MB are not read. The file's
  content is not stored with the proposal.

## Image tags

`POST .../assets/{id}/ai/tags` asks for tags of an image, and `POST .../ai/tags` for many in a job of
type `bulk.ai_tag_assets`. The model is told the tags in use. Proposals are kept in
`ai_tag_proposal`, listed by `GET .../ai/tag-proposals`, and added to the asset only when accepted
with `POST .../ai/tag-proposals/review`. Replacing the asset's file drops the open ones.

## Image alt text

`POST .../entities/{id}/assets/{link}/alt/{locale}/ai` asks for the alt text of an image link of the
record in a locale, which needs the right to edit the record in that locale. The model is given the
image, the file name, the title of the record and the alt text of the link in the other locales, each
only as far as the caller may read it. The proposal is kept in `ai_alt_proposal`, one open per link,
locale and provider, and listed by `GET .../entities/{id}/ai/alt-proposals`. It sets the alt text,
through the same path as an edit by hand, only when accepted with
`POST .../alt/{locale}/ai/{proposal}`. Unlinking the image drops its proposals.

The default alt text of an image (#622) belongs to the asset and not to a link, so its proposals are
kept on their own in `ai_default_alt_proposal`, one open per asset, locale and provider.
`POST .../assets/{id}/alt/{locale}/ai` asks for one, `GET .../assets/{id}/ai/alt-proposals` lists the
open ones and `POST .../assets/{id}/alt/{locale}/ai/{proposal}` accepts or rejects one. They need the
right to edit the locale on some record, as setting the default by hand does. The model is given the
image, the file name and the default alt text in the other locales the caller may read, but no record.
Replacing the asset's file drops the open ones, and a file replaced while the model works is refused.

## Classification

Providers can also suggest the categories and the family of a record (#52). The built-in provider
does; a plugin provider does when it has a `classify` method (see
[plugins](plugins.md#ai-providers)). `GET .../ai/status` tells which providers can (`classifies`).

- `POST .../entities/{id}/ai/classify` asks one provider for a record: `kinds` (`category`,
  `family` or both), `tree` (a category tree code; the master taxonomy when left out),
  `instructions` and `provider` (the first that can classify when left out). Only a record without
  a parent can be classified, and the family of a tree with a variant definition is not asked for.
- `POST .../ai/classify` does the same for a selection of records, like a bulk action, in a job of
  type `bulk.ai_classify`. It is followed on the Background jobs page; it changes nothing on the records, and
  its changed count is of records it proposed something for. A record the provider could not
  classify is reported and skipped.

The model is given the values of the record the user asking may read, in the locale the record is
described in, the categories of the tree with their paths, the families of the type, what the record
has now and the instructions. It answers with at most 3 categories and one family, each with a
confidence from 0 to 1 and a short reason. A tree of more than 1,500 categories is refused for the
built-in provider. What the record already has is not proposed.

A classification is kept in `ai_classification` with its target, confidence, reason, model, input
and who asked and decided. Asking again replaces the provider's open ones for the record, the kind
and the tree. Confidence is shown as high (0.8 and above), medium (0.5 and above) or low.

`GET .../ai/classifications` lists what the caller may see (filters `entity_id`, `kind`, `status`
and `min_confidence`), and `POST .../ai/classifications/review` accepts or rejects up to 100 at
once, each on its own:

- Accepting a category adds the record to it, and keeps its other categories.
- Accepting a family changes the family, as editing the record does: values outside the new family
  go dormant. If the family has changed since it was proposed, accepting is refused unless
  `overwrite_stale` is given.

Both are recorded in the record's history as one version, with the message "Accepted an AI
classification" and the model.

## Data model suggestions

The built-in provider can propose a data model from a sample file (#56); plugin providers cannot, and
`GET .../ai/status` tells which can (`models`). It is implemented in `server/src/domain/modelProposals/` and
needs the right to edit the schema. Unlike other suggestions the proposal is not stored: the client holds the
draft, and sends it back to preview and apply it.

- `POST .../model-proposals` takes a CSV file or workbook (`file`, with `sheet` and `header_row` for a workbook)
  and `instructions`. It answers with a draft, and notes on what was left out or done differently. A file may have
  at most 150 columns. The file is not stored.
- `POST .../model-proposals/preview` reports what the draft would add. It changes nothing.
- `POST .../model-proposals/apply` adds it, given the `plan_hash` of the preview, in one transaction.

What is sent to the model: the name, fill rate and up to 20 sample values of each column, the first 10 rows, the
workspace's entity types, families, groups, attributes and locales, and the instructions. The call may take three
times `AI_TIMEOUT_MS`.

The model only chooses names, types, groups and which column gives which attribute. The server works out the rest:
options come from all values of the column (at most 200, else the attribute is text), decimals from its numbers, and
codes are made unique. An attribute the workspace has is reused when it has the proposed type and a scope that allows
it; otherwise the new one gets another code.

A draft is applied as a [model import](data-model.md#copying-the-model-289): the workspace's own model with the draft
added to it. An item marked `existing` can only gain groups. Types of plugins cannot be extended.

`import_source` in the draft also saves the columns as an import source. A column is left out, and reported in
`unmapped_columns`, when its sampled cells cannot be imported as values of its attribute: measurements need their unit
in the cell, and references need records that exist. When the source creates records, a column is also left out if the
family of the new records does not have its attribute (`not_in_family`).

## Delivery credentials

Channel delivery targets that need a credential (the signing secret of an HTTP push, the secret access
key of S3, the password or private key of SFTP) are encrypted the same way, with `AI_ENCRYPTION_KEY`.
Without it, only the downloadable file method can be saved. Changing the key makes stored credentials
unreadable, and they have to be entered again.

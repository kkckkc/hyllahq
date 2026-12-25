# Plugins

A plugin extends HyllaHQ without changing the core. It can add:

| Extension                             | What it is for                                    |
| ------------------------------------- | ------------------------------------------------- |
| [Attribute types](attribute-types.md) | New kinds of values, with their validation and UI |
| Attribute groups, attributes, types   | A ready-made data model                           |
| Rules                                 | Values derived from other values                  |
| Connectors                            | Moving records to and from other systems          |
| DAM connectors                        | Linking assets that stay in a DAM                 |
| AI providers                          | Proposing values for a person to accept           |
| Translation services                  | Sending texts to translation management systems   |
| Spell checkers                        | Checking the spelling of texts for quality scores |

A plugin is one package that is compiled into the server and the web app. There is no discovery or
runtime loading: a plugin is added by listing it and rebuilding.

> **Attribute types and their web widgets are always bundled and never sandboxed.** They are code of the
> application: the server and the web app call them synchronously on every write, import, search and render, and
> the web widget runs in the app's own origin with the session. A plugin that adds one is trusted like the rest of
> the build, so install only plugins you have reviewed. Workspace administrators cannot upload them; the
> [sandboxed bundles](#external-sandboxed-connectors) cover other extension kinds only.

| Export         | Contents                            | Listed in                                  |
| -------------- | ----------------------------------- | ------------------------------------------ |
| `./definition` | The shared definitions of its types | imported by the two halves                 |
| `./server`     | A `ServerPlugin`                    | `packages/server/src/plugins/installed.ts` |
| `./web`        | A `WebPlugin`                       | `packages/web/src/plugins.ts`              |

## The example plugin

`packages/plugin-example` has one of everything: a `dimensions` attribute type with its input, a
`parcel` entity type with shipping attributes, a rule that adds up the total weight, a connector for
JSON over HTTP, a DAM connector over HTTP, an AI provider that drafts a description from a template, without a model, and a
translation service that sends jobs to a translation management system over JSON.

It is not installed by default. To install it, or a plugin of your own:

1. Add `"@hyllahq/plugin-example": "workspace:*"` to the dependencies of `packages/server` and
   `packages/web`, and run `pnpm install`.
2. List the server half in `packages/server/src/plugins/installed.ts`:

   ```ts
   import { examplePlugin } from '@hyllahq/plugin-example/server';

   export const plugins: ServerPlugin[] = [examplePlugin];
   ```

3. List the web half in `packages/web/src/plugins.ts`:

   ```ts
   import { exampleWebPlugin } from '@hyllahq/plugin-example/web';

   export const plugins: WebPlugin[] = [exampleWebPlugin];
   ```

4. Restart the server and the job server, and rebuild the web app.

A plugin only takes types from the server, so it lists `@hyllahq/server` and `@hyllahq/web` as
development dependencies.

## Namespacing

A plugin has a code, such as `dpp`, and everything it adds is `<plugin>.<code>`: attribute types,
attributes, attribute groups, entity types, rules, connectors, DAM connectors and AI providers. Codes that users
create cannot contain a dot, so neither side can take the other's codes.

The values that rules, connectors and AI providers write have the sources `rule:<plugin>.<code>`,
`import:<plugin>.<code>` and `ai:<plugin>.<code>`, so their [ownership policy and
precedence](data-model.md#ownership-10) apply as to any source. A full code of a rule, connector or
provider is at most 48 characters.

## Configuration

A plugin that needs settings declares a `configSchema`. The values come from the `PLUGIN_CONFIG`
environment variable, a JSON object by plugin code, read by the server and the job server:

```sh
PLUGIN_CONFIG='{"example":{"url":"https://erp.example.com/records","token":"..."}}'
```

The processes do not start with settings the schema refuses, or with settings for a plugin that is
not installed. The settings are the same for every workspace.

## The data model

```ts
export const dppPlugin: ServerPlugin = {
  code: 'dpp',
  attributeTypes: [{ definition: carbonFootprintType }],
  attributeGroups: [{ code: 'passport', label: 'Product passport' }],
  attributes: [
    {
      code: 'footprint',
      label: 'Footprint',
      type: 'dpp.carbon_footprint',
      config: { max_kg: 100 },
      groups: ['passport'] // the plugin's own groups, at least one
    }
  ],
  entityTypes: [{ code: 'certificate', label: 'Certificate', baseGroups: ['dpp.passport'] }]
};
```

The server brings every workspace up to date when it starts, and a new workspace gets the items when
it is created (`packages/server/src/plugins/syncPlugins.ts`). Missing items are created and existing
ones follow the plugin. The changes are in the audit log. Starting fails when a change would
reinterpret stored values, such as another type for an attribute or a removed option. What a plugin
no longer declares is left in place, as it may hold data.

Every attribute must be in at least one group that the same plugin declares. The processes do not start
with a plugin that has an attribute without a group, or in a group it does not declare.

Only the plugin changes what it added. Admins can put a plugin's attribute in their own groups and
use plugin groups in the families of their own types, but they cannot edit, archive, migrate, move or
delete the plugin's attributes and groups, or add attributes to its groups.

The entity types of a plugin are read-only, with their families, requirements, variant levels,
identifier types, primary identifier, title attribute, accepted asset roles and quality criteria. An
import or a received publication leaves them as they are too. This has two limits:

- A plugin cannot declare identifier types, so the records of its types have no external identifiers and
  connectors match them by id.
- A type accepts the asset roles the workspace had when the type was created. Roles added later cannot be
  used on its records.

Settings that admins made before the types became read-only are kept and still work, but cannot be changed.

### When a plugin changes

| Change                                       | What happens at the next start                            |
| -------------------------------------------- | --------------------------------------------------------- |
| A label, description or setting              | Follows the plugin                                        |
| The groups of an attribute or an entity type | Follow the plugin; admins' own groups keep the attribute  |
| `canBeCategorized` switched off              | Stays on, as records may be placed already                |
| Another attribute type, or a removed option  | The server does not start                                 |
| An item that is no longer declared           | Stays, with its values, owned by the plugin and read-only |

## When a plugin is removed

Attributes of a type that is no longer installed stay, and their values can be read and exported.
Writing a value is refused, the web app shows it without an input, and the settings cannot change.
The entity types, attributes and groups are still owned by the plugin, so they cannot be edited either.
Records of its types stay and can still be edited. Installing the plugin again takes them over.

The values that rules, connectors and AI providers wrote stay as they are.

## Rules

A rule derives one attribute from others:

```ts
const totalWeight: PluginRule = {
  code: 'total_weight',
  label: 'Total weight',
  inputs: ['example.net_weight', 'example.packaging_weight'],
  target: 'example.total_weight',
  derive: values => {
    const net = values['example.net_weight'];
    const packaging = values['example.packaging_weight'];
    if (typeof net !== 'number' || typeof packaging !== 'number') return undefined;
    return Number((net + packaging).toFixed(3));
  }
};
```

`derive` runs whenever a value of an input changes, however it is written, in the same transaction
and version, and when a record is created, merged, moved or changes family. It gets the values the
record shows, inherited ones included, and returns the value of the target, or undefined to remove
it. It is synchronous and must be quick.

- A value set by hand wins over the value of a rule, unless the attribute's policy says otherwise.
  A policy that does not list `rule:*` turns the rule off for the attribute.
- A rule never fails the write that ran it. A value it may not set, and an error in `derive`, are
  logged and left out.
- A rule that reads what another writes runs after it, so rules can build on each other. Each runs
  once per record and change, so rules that read each other cannot loop.
- Rules of plugins read and write values without a locale or channel only.
- A variant that inherits every input gets no value of its own, unless the target belongs to its
  level.
- Rules of plugins are not run for records that existed before the rule was added, nor by an
  attribute migration. They catch up on the next change of an input.

Administrators define rules of their own in the app, without code: see
[Rules](data-model.md#rules).

## Connectors

A connector implements `push`, `pull` or both:

```ts
type PluginConnector = {
  code: string;
  label: string;
  push?(records: ConnectorRecord[], context): Promise<void>;
  pull?(
    cursor: unknown,
    context
  ): Promise<{ records: PulledRecord[]; cursor: unknown; done: boolean }>;
};
```

A workspace administrator starts a run with `POST /api/workspaces/{workspace}/connectors/{code}/runs`
and `{"direction": "push"}` or `"pull"`, and follows it with
`GET /api/workspaces/{workspace}/connector-runs/{id}`. The job server runs it.

- **push** gets every record of the workspace, 100 at a time, with its identifiers and the values it
  shows. After a failure the records since the last successful call are sent again, so the receiver
  must accept a record twice.
- **pull** returns pages of records, matched by id or [external identifier](data-model.md), and their
  values by attribute code. Records must exist; unknown ones and refused values are reported on the
  run. Each page is one transaction, so keep pages small. The cursor of the last page written is
  given again after a failure, so it must be JSON.

What a pull writes is treated as an import: it is subject to ownership, raises a conflict where it
differs from a value set by hand, and runs rules.

## External (sandboxed) connectors

A workspace administrator can add a **pull** or **push** connector, a **translation service**, an **AI provider**, **rules**, a **notification channel**, a **spell checker** or a **DAM**, without rebuilding HyllaHQ, by uploading a
JavaScript bundle. It is run in [QuickJS](https://github.com/justjake/quickjs-emscripten) in an executor
process of its own, so the code of one workspace cannot reach the database, the file system, the
environment or the credentials of the server, or the data of another workspace. Attribute types and browser widgets
cannot be uploaded: they have to be bundled with the application and run without a sandbox (see the top of this page).

A bundle comes with a manifest:

```json
{
  "manifest_version": 1,
  "code": "json",
  "label": "JSON over HTTP",
  "version": "1.0.0",
  "directions": ["pull"],
  "allowed_hosts": ["connector.example.com", "*.cdn.example.com"],
  "config_fields": [{ "key": "url", "label": "Address", "required": true }]
}
```

and defines `pull`, which gets the cursor of the last committed page and the settings of the
installation, and returns the same page as a built-in pull connector (`{ records, cursor, done }`):

```js
globalThis.pull = async ({ cursor, config }) => {
  const response = await host.fetch({ url: config.url + (cursor ? `?cursor=${cursor}` : '') });
  return JSON.parse(response.body);
};
```

`directions` names what the bundle does, `pull`, `push`, `translate` and/or `ai` (`pull` when left out), and
a run can only go in a direction the pinned bundle declares.

A bundle that declares `push` defines `push`, which gets a batch of records and the settings, and
answers for **each** record:

```js
globalThis.push = async ({ records, config }) => {
  const response = await host.fetch({
    url: config.url,
    method: 'POST',
    body: JSON.stringify(records)
  });
  return { results: records.map(record => ({ id: record.id, status: 'ok' })) };
};
```

- `records` are the records of a built-in push connector (`id`, `status`, `identifiers` and the
  `values` the record shows). A run sends every record of the workspace, and never those of another.
- `results` has one entry per record, by `id`: `{ id, status: 'ok' }` or `{ id, status: 'error',
  message? }`. An `error` is a refusal that sending again would not change; it is reported on the
  run for that record and the run goes on. A result that leaves out a record, repeats one or names
  one that was not sent fails the run. A guest that throws, or a request that fails, fails the batch.
- Batches are at most `push_batch_size` records (up to 100) and, as JSON, under the payload limit;
  `push` is called once for each, in an executor of its own. A record that alone is over the limit
  is reported as an error and not sent.
- A run is in chunks of 100 records and its progress is committed after each chunk. After a failure
  the chunk that was not committed is sent again, with the bundle the run started with, so the
  other system must accept a record twice; use the record `id` as the key.

A bundle that declares `translate` is a **translation service**. It defines `translate`, which gets a
batch of segments and answers for **each** one:

```js
globalThis.translate = async ({ source_locale, target_locale, segments, config }) => {
  const response = await host.fetch({
    url: config.url,
    method: 'POST',
    body: JSON.stringify(segments)
  });
  return { translations: JSON.parse(response.body).map(t => ({ key: t.key, value: t.text })) };
};
```

- A segment is `{ key, type, max_length, source, context, glossary?, memory? }` as for a built-in
  translation service, without the ids of the record and the attribute. `glossary` and `memory` hold only
  what the person who sent the job may read.
- `translations` has one entry per `key`: `{ key, value, details? }`, `details` being kept as the
  provenance. A key that was not sent, or one answered twice, fails the call. A segment left out, with a
  value that is not text or longer than `max_length` fails only that value, which is reported on the job.
- Segments come in batches of at most `translate_batch_size` (up to 100, 50 when left out) and under
  the payload limit.
- The service is listed with the others (`GET .../translations/services`) as `sandbox.<code>`, and a job
  is sent to it like any other. The send job calls `translate` itself, a chunk at a time, instead of
  submitting and polling; values are written (or submitted for review) like those a polled service
  returns, as source `translation:sandbox.<code>`, and a retry translates with the bundle the job started with.
  A job takes as many values as one for the AI model.
- `POST .../translations/{locale}/suggest` with `{ service, entity_id, attribute_id }` translates one value
  now, for the editor to accept; nothing is saved. To keep it quick, the executors are started ahead of
  time: `EXTERNAL_CONNECTOR_WARM_EXECUTORS` (default 2, 0 starts one per call) are kept waiting. An executor
  takes **one** invocation and is then ended, so the state of one run never reaches another.

A bundle that declares `rule` defines **rules** that run inside a write, like the [rules of plugins](#rules). The manifest
lists them: `"rules": [{ "code", "label", "inputs": [attribute codes], "target": attribute code }]`. The bundle defines
`derive({ rule, values, config })`, where `values` holds only the inputs the record shows, and returns `{ value }` for
the target, or `{}` for none, which removes the value the rule wrote. The rule runs as `sandbox.<installation>.<rule>`
and writes as `rule:sandbox.<installation>.<rule>`; the host checks the value as it checks any other, and an
attribute policy can leave it out. A rule is a pure function of its input:

- It gets no `host.fetch`, no clock (`Date.now()` is always 0) and no `Math.random`, so the same input gives the same
  answer. Each executor takes one call, from the same pool as other bundles.
- It has a budget of its own, `EXTERNAL_RULE_CPU_MS` (default 50) and `EXTERNAL_RULE_WALL_CLOCK_MS` (default 250).
- **A rule never fails the write.** On a timeout, a crash, a limit or a result that is not `{ value }`, the target keeps the
  value it had, the write goes on, and the failure is logged and reported as a problem of the rule.
  After 5 failures in a row an installation's rules are left alone for 60 seconds, so that a broken bundle does not
  make every write wait. The answer for one input is reused within a write.
- Rules of bundles read and write values without a locale or channel only, and run in the order their inputs and
  targets require, among the other rules.

An example is `packages/plugin-example/external/json-rule.js`.

A bundle that declares `ai` is an **AI provider**. `ai_operations` names the functions it defines, `suggest`,
`classify`, `tag` and/or `describe` (alt text); all of them when left out. Each is called with
`{ request, config }`, where `request` is what a plugin provider gets (see [AI providers](#ai-providers)); `tag`
and `describe` also get the image as `{ mimeType, data }`, base64 encoded, and an image that does not fit in
`EXTERNAL_CONNECTOR_MAX_PAYLOAD_BYTES` fails the call. They return what the built-in provider produces, plus the
`model` and optionally `input` and `usage`:

```js
globalThis.suggest = async ({ request, config }) => {
  const response = await host.fetch({
    url: config.url,
    method: 'POST',
    body: JSON.stringify(request)
  });
  const { value, model, usage } = JSON.parse(response.body);
  host.emit(String(value)); // optional: shown in the editor while the value is made
  return { value, model, usage }; // usage: { input_tokens, output_tokens, cost?: { amount, currency } }
};
```

`suggest` returns `{ value }`, `classify` `{ categories, family }` (ids from the request; others are dropped),
`tag` `{ tags }` and `describe` `{ text }`. The provider is offered as `sandbox.<code>` beside the others and its
proposals are reviewed the same way. Every valid call is counted in the usage of the workspace, with the tokens and
cost the guest reported, or none if it reported none; nothing is estimated. `GET .../ai/usage` totals the last 30
days per provider and operation, and the page of sandboxed connectors shows them. The built-in model's usage is not
recorded. `POST .../suggestions/stream` is `suggest` as a stream of events: `delta` for each `host.emit`, then
`done` with the proposal, which the web app uses to show the text as it is written. Calls go to a warm executor
(see below). The example is `packages/plugin-example/external/json-ai-provider.js`.

`host.fetch({ url, method?, headers?, body? })` is the only thing the guest can call, besides `host.emit(text)`. It resolves to
`{ status, headers, body }` with the body as text. `method` is `GET` or `POST`.

The API is under `/api/workspaces/{workspace}/external-connectors`, for administrators
(`members.manage`):

- `POST .../bundles` stores a bundle. A bundle never changes and is pinned by the hash of its source;
  uploading the same source again returns the stored bundle.
- `PUT .../{code}` installs it: the pinned bundle, the **approved hosts** (a subset of the hosts the
  manifest declares), the settings and an optional credential. `PATCH .../{code}` disables or enables
  it, `DELETE` removes the installation.
- A run is started like any connector, with the code `sandbox.<code>`
  (`POST .../connectors/sandbox.json/runs`), and its pages are written by the same import path.

**What the host enforces**

- **Requests** go through the host: only https (http and private addresses only where
  `EXTERNAL_CONNECTOR_ALLOW_PRIVATE_NETWORKS` allows it), only to approved hosts, never to a private
  network, and redirects are not followed. The host adds `Authorization: Bearer <credential>`; a guest
  cannot set `Authorization` or read the credential. A stored credential is encrypted with
  `AI_ENCRYPTION_KEY`, never returned, and has to be entered again when the approved hosts change.
- **Limits** per invocation: CPU time of the guest (`EXTERNAL_CONNECTOR_CPU_MS`, waiting for requests
  does not count), wall-clock time (`..._WALL_CLOCK_MS`, after which the executor is killed), memory
  (`..._MEMORY_MB`), number of requests (`..._MAX_FETCHES`) and the size of a request, a response and
  the page (`..._MAX_PAYLOAD_BYTES`).
- **Shares of the sandbox**: a process runs at most `..._MAX_CONCURRENT` executors at once and a workspace at most
  `..._MAX_CONCURRENT_PER_WORKSPACE`, so one workspace cannot starve the others. A run that finds no free executor waits
  up to `..._QUEUE_TIMEOUT_MS`, calls someone waits for (suggestions, rules) before jobs, and the workspaces are served in
  turn. A rule in a write never waits: it is skipped with `external_busy`, which does not count towards pausing it. A
  workspace may also start `..._MAX_RUNS_PER_MINUTE` runs and keep executors busy for `..._MAX_BUSY_MS_PER_MINUTE` in a
  minute. A run that is turned away is retried like a broken connection. The counts are kept in memory, so the API server
  and the job server each apply them to their own executors. See [sandbox isolation](sandbox-isolation.md).
- **The page** (or, for a push, the results) is validated before anything is written. A page that is
  invalid, a limit that is exceeded, a refused request and an error of the guest fail the run at once. A broken connection is
  tried again.
- **Retries** run the bundle the run was started with, also if another version is pinned meanwhile,
  and continue from the cursor of the last committed page.

The example in `packages/plugin-example/external/json-connector.js` is the JSON connector above as a
bundle, `json-push-connector.js` is a push connector and `json-translation-service.js` a translation service.

## DAM connectors

A DAM connector links assets of a digital asset management system, listed in the plugin's `dams`:

```ts
type PluginDam = {
  code: string;
  label: string;
  search({ text?, cursor? }, context): Promise<{ assets: DamAsset[]; next_cursor?: string }>;
  get(id, context): Promise<DamAsset | null>; // null when it is no longer there
  read(id, context): Promise<ReadableStream<Uint8Array>>; // the original file
  preview?(id, context): Promise<{ content_type: string; body: ReadableStream } | null>;
};

type DamAsset = {
  id: string;
  name: string;
  content_type: string;
  size: number;
  revision: string; // changes whenever the file does
  tags?: string[];
  licence?: 'owned' | 'licensed' | 'unknown';
  licence_holder?: string | null;
  licence_note?: string | null;
  expires_at?: string | null; // YYYY-MM-DD
};
```

Users link assets from the asset library or a record's Assets tab. A linked asset has roles,
inheritance and channel delivery like an uploaded one, but **its original is not copied**: only the
thumbnail and channel renditions are stored, and the DAM is read when the file is downloaded or
rendered. So the server and the job server must both reach the DAM.

The DAM owns the file, name, licence, holder, note and expiry, which cannot be changed in HyllaHQ.
Tags the DAM adds or removes follow it, and tags added in HyllaHQ stay. The job `assets.sync-dam`
brings linked assets up to date every night. An asset that is gone from the DAM is kept and marked
as missing. Deleting a linked asset changes nothing in the DAM.

`preview` gives the small images to choose by; only JPEG, PNG, WebP and GIF are shown. The settings
are those of the plugin, the same for every workspace.

The example DAM takes its address from `damUrl`, and asks `GET assets?q&cursor`, `assets/{id}`,
`assets/{id}/file` and `assets/{id}/preview` below it.

## AI providers

A provider suggests a value for one attribute of a record:

```ts
type PluginAiProvider = {
  code: string;
  label: string;
  suggest(
    request: SuggestionRequest,
    context
  ): Promise<{ value: unknown; model: string; input?: unknown }>;
};
```

`request` holds the attribute, the locale and channel, optional instructions from the user and the
values of the record. Only values the user may read are given to the provider.

`POST .../entities/{id}/values/{attribute}/{locale}/{catalog}/{channel}/suggestions` with
`{"provider": "example.template"}` stores the answer as a proposal, which does not show until it is
accepted with `.../suggestions/{provider}/accept`; `/reject` sets it aside. The value is checked as
any value is. The model, the request and whatever the provider returns as `input` (such as the
prompt it sent) are kept as its provenance. Plugin providers are offered in the UI beside the
built-in one; see [AI suggestions](ai.md).

A provider can also classify records, with an optional method:

```ts
classify?(
  request: ClassificationRequest,
  context
): Promise<{
  categories: { id: string; confidence: number; reason?: string | null }[];
  family: { id: string; confidence: number; reason?: string | null } | null;
  model: string;
  input?: unknown;
}>;
```

`request` holds the values of the record the user may read, its type, the categories of the chosen
tree (each with its path from the root), the families of its type, what it has now and the user's
instructions. An empty list of categories or families means they were not asked for. Answer with
ids from the request and a confidence from 0 to 1; ids that were not offered are left out. See
[classification](ai.md#classification).

## Translation services

A translation service sends texts to a translation management system and brings the translations
back:

```ts
type PluginTranslationService = {
  code: string;
  label: string;
  submit(job: TranslationJobRequest, context): Promise<{ external_id: string }>;
  poll(
    external_id: string,
    context
  ): Promise<{
    status: 'in_progress' | 'completed' | 'failed' | 'cancelled';
    message?: string;
    translations: { key: string; value: unknown; details?: Record<string, unknown> }[];
  }>;
  cancel?(external_id: string, context): Promise<void>;
};
```

A user sends a language with `POST /api/workspaces/{workspace}/translations/{locale}/jobs` and
`{"service": "example.tms"}`, or from the Translations page. The job takes the missing and outdated
text values of the locale that the user may edit (or the `items` asked for), translated from the
fallback locale. Values at a service or in review are left out, and the values of a job leave the
translation queue until they are returned.

- **submit** gets the job with its id, the source and target locale, and one segment per value: a
  `key`, the record, attribute and channel, the source text, the length limit and some context. It
  runs on the job server and is tried again after a failure, so use the job id to create the job
  once.
  A segment also has the `glossary` terms found in its source (a null translation means the term
  is not translated) and up to three `memory` matches, earlier translations of similar sources
  that the sender can read, each with a `score` in percent. Both are left out when there are none.
- **poll** is called every five minutes for each job in progress, or at once when a user asks to
  check it. It returns what is translated so far; a key returned before is ignored, so it may
  return everything each time. Once the status is no longer `in_progress` the job is done and
  values not returned go back to the queue.
- **cancel**, when there is one, is called when a user cancels the job.

A returned translation is written as source `translation:<plugin>.<code>` and replaces an outdated
translation set by hand, as accepting an AI suggestion does; a rule or import with precedence
stands, and the value is reported as refused on the job. When the locale requires review the
translation is submitted as a change request instead. The translation records the source as it
was sent, so it shows as outdated if the source changed while it was at the service. The job,
who sent it and whatever the service returns as `details` (such as the translator) are kept as
its provenance, returned by `GET .../translations/provenance`.

## Notification channels

A channel delivers notifications somewhere other than the inbox and email, such as a chat:

```ts
type PluginNotificationChannel = {
  code: string;
  label: string;
  deliver(message: NotificationMessage, context: { config; signal: AbortSignal }): Promise<void>;
};
```

It is listed as `<plugin>.<code>` in every user's notification settings as soon as the plugin is
installed, and is off until a user turns it on. `message` holds the recipient, the workspace, the
title and body in the reader's language, a link into the app (null unless email is set up) and an
idempotency key that stays the same between attempts. The job server calls `deliver`, and retries
a call that throws. The plugin's settings come from `PLUGIN_CONFIG`.

A bundle that declares `notify` in a workspace is a **notification channel** delivered in the sandbox. Its manifest
lists `channels` (up to 5, each with a `code` and a `label`), and users of the workspace see each as
`sandbox.<installation>.<channel>` in their notification settings, off until they turn it on. `notify({ channel, message, config })`
gets the same `message` as a plugin channel, including the `idempotency_key` that stays the same between attempts, and
returns an object when it delivered. It may call `host.fetch` to the approved hosts with the installation's credential.
A crash or a full sandbox is retried like a plugin channel that throws; a limit, an error of the bundle, or an
installation that is disabled or removed is not retried. The example is `packages/plugin-example/external/json-notify.js`.

A bundle that declares `spellcheck` in a workspace is a **spell checker** run in the sandbox. A workspace
administrator chooses it as `sandbox.<installation>` under Quality (the checker of the server stays the default), which queues
every record to be scored again; results are cached under that code. `spellcheck({ text, locale, config })` returns
`{ status: 'unsupported' }`, `{ status: 'too_long' }` or `{ status: 'checked', issues: [{ offset, length, suggestions }] }`.
The host checks that each issue lies inside the text and keeps at most 5 suggestions, and takes the word from the text.
It may call `host.fetch` to the approved hosts. A crash or a full sandbox is retried later with a growing delay; a limit,
an error or an invalid answer is never taken for a text without misspellings, and the record is tried again later too.
The example is `packages/plugin-example/external/json-spellcheck.js`.

A bundle that declares `dam` is a **DAM connector** run in the sandbox. Users choose it as `sandbox.<installation>` where
they link assets, next to the DAMs of plugins; links keep that code. `search({ text, cursor, config })` returns
`{ assets, next_cursor? }` and `get({ id, config })` an asset or `null`, validated like the assets of a plugin DAM. A file
does not pass through the guest, which can only hold capped text bodies: `read({ id, config })` and, when the manifest has
`dam_preview: true`, `preview({ id, config })` return a download descriptor `{ url, headers?, content_type?, size? }` (or
`null` for no preview), and the host requests the URL itself and streams the bytes. The request goes through the same
checks as `host.fetch`: an approved host only, https, no private networks, no redirects, and the credential of the
installation set by the host (a header of the guest named `authorization` is dropped). The download stops at the largest
file size of assets and after ten minutes; a descriptor that claims a larger size is refused before it starts, and a 404 means
the DAM no longer has the file. The example is `packages/plugin-example/external/json-dam.js`.

## Spell checkers

A checker is added next to the built-in `none` and `languagetool`, and is chosen for the whole
installation with `SPELLCHECK_PROVIDER=<plugin>.<code>`:

```ts
spellCheckers: [{ code: 'words', create: () => ({ check: async (text, locale) => ... }) }]
```

`check` answers with the misspelled words and their suggestions, or `unsupported` for a language it
does not know (`packages/server/src/spellcheck/spellChecker.ts`). Only the job server calls it, and a
failed call is retried.

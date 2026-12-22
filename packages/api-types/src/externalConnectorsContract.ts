import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';

/** The only version of the manifest so far. */
export const EXTERNAL_CONNECTOR_MANIFEST_VERSION = 1;

/** The most records one call of `push` gets. */
export const EXTERNAL_CONNECTOR_MAX_PUSH_BATCH = 100;

/** The most segments one call of `translate` gets. */
export const EXTERNAL_CONNECTOR_MAX_TRANSLATE_BATCH = 100;

/** The functions a bundle can define. */
export const externalConnectorDirectionSchema = z.enum([
  'pull',
  'push',
  'translate',
  'ai',
  'rule',
  'notify',
  'spellcheck',
  'dam'
]);

/** The operations of an AI provider bundle: the functions it defines. */
export const externalAiOperationSchema = z.enum(['suggest', 'classify', 'tag', 'describe']);

export type ExternalAiOperation = z.infer<typeof externalAiOperationSchema>;

/** The directions a bundle with no `directions` in its manifest supports. */
export const EXTERNAL_CONNECTOR_DEFAULT_DIRECTIONS = ['pull'] as const;

/** The most JavaScript a bundle may hold. */
export const EXTERNAL_CONNECTOR_MAX_SOURCE_BYTES = 500_000;

const code = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]{0,31}$/,
    'Use lower case letters, digits and underscores, starting with a letter'
  );

/** A host a connector may request, such as `api.example.com` or `*.example.com`. */
const host = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$|^localhost$/,
    'Give a host name without a scheme or a path'
  );

/** The most rules one bundle may declare. */
export const EXTERNAL_RULES_MAX = 10;

/** A rule of a bundle: it reads the inputs and sets the target, all given by attribute code. */
export const externalRuleDeclarationSchema = z.object({
  code,
  label: z.string().trim().min(1).max(100),
  inputs: z.array(z.string().min(1).max(100)).min(1).max(10),
  target: z.string().min(1).max(100)
});

export type ExternalRuleDeclaration = z.infer<typeof externalRuleDeclarationSchema>;

/** The most channels one bundle may declare. */
export const EXTERNAL_CHANNELS_MAX = 5;

/** A notification channel of a bundle; users choose it as `sandbox.<installation>.<code>`. */
export const externalChannelDeclarationSchema = z.object({
  code,
  label: z.string().trim().min(1).max(100)
});

export type ExternalChannelDeclaration = z.infer<typeof externalChannelDeclarationSchema>;

export const externalConnectorManifestSchema = z
  .object({
    manifest_version: z.literal(EXTERNAL_CONNECTOR_MANIFEST_VERSION),
    code,
    label: z.string().trim().min(1).max(100),
    version: z
      .string()
      .trim()
      .min(1)
      .max(50)
      .describe('Shown to administrators; pinned by content'),
    directions: z
      .array(externalConnectorDirectionSchema)
      .min(1)
      .max(8)
      .optional()
      .describe(
        'What the bundle does, `pull`, `push`, `translate`, `ai`, `rule`, `notify`, `spellcheck` and/or `dam`; `pull` when left out'
      ),
    ai_operations: z
      .array(externalAiOperationSchema)
      .min(1)
      .max(4)
      .optional()
      .describe(
        'The functions of an `ai` bundle, `suggest`, `classify`, `tag` and/or `describe`; all of them when left out'
      ),
    translate_batch_size: z
      .number()
      .int()
      .min(1)
      .max(EXTERNAL_CONNECTOR_MAX_TRANSLATE_BATCH)
      .optional()
      .describe('The most segments one call of `translate` gets; 50 when left out'),
    push_batch_size: z
      .number()
      .int()
      .min(1)
      .max(EXTERNAL_CONNECTOR_MAX_PUSH_BATCH)
      .optional()
      .describe('The most records one call of `push` gets; 100 when left out'),
    rules: z
      .array(externalRuleDeclarationSchema)
      .max(EXTERNAL_RULES_MAX)
      .optional()
      .describe('The rules of a `rule` bundle; each is run by `derive` as the record changes'),
    channels: z
      .array(externalChannelDeclarationSchema)
      .max(EXTERNAL_CHANNELS_MAX)
      .optional()
      .describe('The notification channels of a `notify` bundle; each is delivered by `notify`'),
    dam_preview: z
      .boolean()
      .optional()
      .describe('Whether a `dam` bundle defines `preview`, a small image to choose an asset by'),
    allowed_hosts: z
      .array(host)
      .max(20)
      .describe('The hosts the bundle may request; an installation approves some of them'),
    config_fields: z
      .array(
        z.object({
          key: z.string().regex(/^[a-z][a-zA-Z0-9_]{0,31}$/),
          label: z.string().trim().min(1).max(100),
          required: z.boolean().default(false)
        })
      )
      .max(20)
      .default([])
      .describe('The settings of an installation, given to the bundle as text')
  })
  .refine(
    manifest =>
      !(manifest.directions ?? []).includes('rule') ||
      (manifest.rules !== undefined && manifest.rules.length > 0),
    { message: 'A bundle with the direction `rule` declares its rules', path: ['rules'] }
  )
  .refine(
    manifest =>
      !(manifest.directions ?? []).includes('notify') ||
      (manifest.channels !== undefined && manifest.channels.length > 0),
    { message: 'A bundle with the direction `notify` declares its channels', path: ['channels'] }
  );

export type ExternalConnectorManifest = z.infer<typeof externalConnectorManifestSchema>;

export const externalConnectorBundleSchema = z.object({
  id: z.string(),
  code: z.string(),
  version: z.string(),
  content_hash: z.string().describe('SHA-256 of the source; a version is pinned by it'),
  manifest: externalConnectorManifestSchema,
  created_at: z.string()
});

export type ExternalConnectorBundle = z.infer<typeof externalConnectorBundleSchema>;

export const externalConnectorInstallationSchema = z.object({
  code: z.string().describe('The code of the connector without prefix'),
  connector: z.string().describe('The code to run it with, `sandbox.` and the code'),
  label: z.string(),
  bundle_id: z.string().describe('The pinned bundle'),
  bundle_version: z.string(),
  directions: z.array(externalConnectorDirectionSchema).describe('What the pinned bundle can run'),
  enabled: z.boolean(),
  approved_hosts: z.array(z.string()),
  config: z.record(z.string(), z.string()),
  has_credential: z.boolean().describe('Whether a credential is stored; it cannot be read'),
  created_at: z.string(),
  updated_at: z.string()
});

export type ExternalConnectorInstallation = z.infer<typeof externalConnectorInstallationSchema>;

const workspaceParam = z.object({ workspace: z.string() });
const codeParams = workspaceParam.extend({ code });

/**
 * Pull and push connectors supplied by a workspace as JavaScript bundles, run in a sandbox. A bundle is
 * immutable and pinned by its content; an installation chooses the bundle, the hosts it may
 * request, its settings and its credential. Workspace administrators only.
 */
export const externalConnectorsContract = {
  externalConnectors: {
    listBundles: oc
      .meta(access({ capability: 'members.manage' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/external-connectors/bundles' })
      .input(workspaceParam)
      .output(z.array(externalConnectorBundleSchema)),
    uploadBundle: oc
      .meta(access({ capability: 'members.manage' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/external-connectors/bundles',
        successStatus: 201,
        description:
          "The bundle defines `pull({ cursor, config })` and/or `push({ records, config })` as its manifest declares, and may call `host.fetch`. `push` returns `{ results: [{ id, status: 'ok' | 'error', message? }] }`, one per record. `translate({ source_locale, target_locale, segments, config })` returns `{ translations: [{ key, value, details? }] }`, one per segment key. An `ai` bundle defines `suggest`, `classify`, `tag` and/or `describe`, each called with `{ request, config }` and returning the answer with `model` and optionally `usage: { input_tokens, output_tokens, cost? }`; `host.emit(text)` streams partial text to the editor. A `notify` bundle defines `notify({ channel, message, config })`, called with the message to deliver (recipient, title, body, url, language and a stable `idempotency_key`) and returning an object when it is delivered; it may call `host.fetch`. A `spellcheck` bundle defines `spellcheck({ text, locale, config })` returning `{ status: 'unsupported' }`, `{ status: 'too_long' }` or `{ status: 'checked', issues: [{ offset, length, suggestions }] }` (offsets in UTF-16 code units of the text, up to 5 suggestions each); a workspace chooses it as its spell checker. A `dam` bundle defines `search({ text, cursor, config })` returning `{ assets, next_cursor? }` and `get({ id, config })` returning an asset or null, with `id`, `name`, `content_type`, `size` and `revision`; `read({ id, config })` and, when the manifest has `dam_preview`, `preview({ id, config })` return a download descriptor `{ url, headers?, content_type?, size? }` (or null for no preview) instead of the bytes: the host requests the URL itself, to an approved host only, with the credential of the installation. Uploading the same source again returns the existing bundle"
      })
      .input(
        workspaceParam.extend({
          manifest: externalConnectorManifestSchema,
          source: z.string().min(1).max(EXTERNAL_CONNECTOR_MAX_SOURCE_BYTES)
        })
      )
      .output(externalConnectorBundleSchema),
    list: oc
      .meta(access({ capability: 'members.manage' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/external-connectors' })
      .input(workspaceParam)
      .output(z.array(externalConnectorInstallationSchema)),
    install: oc
      .meta(access({ capability: 'members.manage' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/external-connectors/{code}',
        description:
          'Creates or changes the installation. Changing the approved hosts requires the credential to be given again, so it is only sent where it was saved for'
      })
      .input(
        codeParams.extend({
          bundle_id: z.string(),
          enabled: z.boolean().default(true),
          approved_hosts: z.array(host).max(20),
          config: z.record(z.string(), z.string().max(2000)).default({}),
          credential: z
            .string()
            .min(1)
            .max(2000)
            .nullable()
            .optional()
            .describe(
              'Sent as a bearer token to approved hosts; left out keeps it, null removes it'
            )
        })
      )
      .output(externalConnectorInstallationSchema),
    setEnabled: oc
      .meta(access({ capability: 'members.manage' }))
      .route({ method: 'PATCH', path: '/workspaces/{workspace}/external-connectors/{code}' })
      .input(codeParams.extend({ enabled: z.boolean() }))
      .output(externalConnectorInstallationSchema),
    remove: oc
      .meta(access({ capability: 'members.manage' }))
      .route({ method: 'DELETE', path: '/workspaces/{workspace}/external-connectors/{code}' })
      .input(codeParams)
      .output(z.object({ ok: z.boolean() }))
  }
};

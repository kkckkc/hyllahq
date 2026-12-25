import { randomUUID } from 'node:crypto';
import type {
  AiAltProposal,
  AiDefaultAltProposal,
  AiProposal,
  AiTagProposal
} from '../../api-types/src/aiContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import type { ModelRequest } from '@hyllahq/server/domain/ai/aiModel';
import { testPdf, testScannedPdf } from '@hyllahq/server/domain/ai/testPdf';
import { createExtractJob } from '@hyllahq/server/domain/aiSuggestions/extractJob';
import { createTagJob } from '@hyllahq/server/domain/aiSuggestions/tagJob';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import type { AnyJobDefinition } from '@hyllahq/server/domain/jobs/jobDefinition';
import { createMemoryStorage } from '@hyllahq/server/storage/memoryStorage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';
import { everyDefaultAssetRole } from '@hyllahq/server/domain/assets/defaultAssetRoles';

const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  OPENAI_API_KEY: 'installation-key',
  OPENAI_BASE_URL: 'https://models.example.com/v1',
  OPENROUTER_API_KEY: 'router-key'
});
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let storage: ReturnType<typeof createMemoryStorage>;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let recordId: string;
let attributeIds: Record<string, string>;
let asked: ModelRequest[];
/** What the model answers instead, when a test sets it */
let answered: object[] | null;
let failScan: boolean;

type Run = {
  id: string;
  kind: string;
  status: string;
  name: string;
  progress: { total: number; done: number; changed: number; failed: number; unchanged: number };
  ai_extraction: boolean;
  ai_tagging: boolean;
};
type Extraction = {
  items: AiProposal[];
  files: { name: string; status: string; error: string | null }[];
};

/** Tells a brand and weight from a document, and a brand and colour from an image. */
const model = async (request: ModelRequest) => {
  asked.push(request);
  if (failScan && request.document) throw new Error('Provider limit');
  if (request.system.includes('write alt text')) return '{"alt": "  A red leather boot  "}';
  if (request.system.includes('You tag images')) return '{"tags": ["Boot", "red", "a,b"]}';
  if (answered) return JSON.stringify({ values: answered });
  const values = request.images
    ? [
        { code: 'brand', value: 'From image', evidence: 'On the label' },
        { code: 'colour', value: 'Red', evidence: 'The boot is red' }
      ]
    : [
        { code: 'brand', value: 'Nordkap', evidence: 'Brand: Nordkap' },
        { code: 'weight', value: { amount: 2, unit: 'kg' }, evidence: 'Weight: 2 kg' },
        { code: 'colour', value: { not: 'text' } },
        { code: 'unknown', value: 'x' }
      ];
  return JSON.stringify({ values });
};

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T = Record<string, unknown>>(response: Response | Promise<Response>) => {
  const resolved = await response;
  const parsed = await resolved.json();
  if (!resolved.ok) throw new Error(`${resolved.status}: ${JSON.stringify(parsed)}`);
  return parsed as T;
};

const upload = async (name: string, type: string, bytes: Uint8Array) =>
  (
    await json<{ id: string }>(
      app.request(`/api${base}/assets`, {
        method: 'POST',
        headers: {
          'content-type': type,
          'content-disposition': `attachment; filename="${name}"`,
          cookie
        },
        body: new Uint8Array(bytes)
      })
    )
  ).id;

const link = (assetId: string, role: string) =>
  json<{ id: string }>(
    call('POST', `${base}/entities/${recordId}/assets`, { asset_id: assetId, role })
  );

/** A small red PNG. */
const photo = async () =>
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAARUlEQVRYhe3YsQkAMAwDwd9/Ng2VHdykOXBvELYeqdWXyeJIPceVd4qBjGUGEsFisBgsDhaDxWBxsCgtJpinipjypbMGD4yM+z0gokmtAAAAAElFTkSuQmCC',
    'base64'
  );

const runJobs = async (definition: AnyJobDefinition) => {
  const server = createJobServer({
    db,
    definitions: [definition],
    id: 'worker',
    name: 'Worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  await server.poll();
  await server.idle();
};

const extract = (body: object = {}) =>
  json<Extraction>(call('POST', `${base}/entities/${recordId}/ai/extract`, body));

const review = (path: string, ids: string[], decision: 'accept' | 'reject' = 'accept') =>
  json<{ results: { status: string; error: string | null }[] }>(
    call('POST', `${base}/ai/${path}/review`, { ids, decision })
  );

const byCode = (items: AiProposal[]) =>
  Object.fromEntries(items.map(item => [item.attribute.code, item]));

beforeEach(async () => {
  asked = [];
  answered = null;
  failScan = false;
  db = await createTestDatabase();
  storage = createMemoryStorage();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    storage,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt),
    aiModel: model
  });
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password })
  });
  cookie = login.headers
    .getSetCookie()
    .map(c => c.split(';')[0])
    .join('; ');
  typeId = (
    await json<{ id: string }>(
      call('POST', `${base}/entity-types`, {
        code: 'product',
        label: 'Product',
        asset_roles: everyDefaultAssetRole()
      })
    )
  ).id;
  const group = randomUUID();
  await db.attributes.createGroup({
    id: group,
    workspace_id: 'default',
    code: 'all',
    label: 'All',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 0,
    sources: null,
    created_at: now,
    updated_at: now
  });
  await db.entities.setEntityTypeGroups('default', typeId, [group]);
  attributeIds = {};
  for (const [code, type, attributeConfig] of [
    ['brand', 'text', {}],
    ['colour', 'text', {}],
    ['weight', 'measurement', { family: 'weight', default_unit: 'kg' }]
  ] as const) {
    attributeIds[code] = (
      await json<{ id: string }>(
        call('POST', `${base}/attributes`, {
          code,
          label: code,
          type,
          group_ids: [group],
          overridable: code === 'brand',
          config: attributeConfig
        })
      )
    ).id;
  }
  recordId = (
    await json<{ id: string }>(call('POST', `${base}/entities`, { entity_type_id: typeId }))
  ).id;
});

afterEach(() => db.core.close());

describe('extracting from the files of a record', () => {
  const configureOpenRouter = () =>
    db.ai.saveConfig({
      workspace_id: 'default',
      enabled: true,
      provider: 'openrouter',
      api_key_enc: null,
      base_url: null,
      model: null,
      temperature: null,
      system_prompt: null,
      anomaly_check: false,
      anomaly_check_max_records: 200,
      updated_at: now
    });

  it('reads a scanned PDF and keeps its provenance without the document contents', async () => {
    await configureOpenRouter();
    const scan = await testScannedPdf();
    const sheet = await upload('scan.pdf', 'application/pdf', scan);
    await link(sheet, 'certificate');
    const { items, files } = await extract();
    expect(files).toMatchObject([{ name: 'scan.pdf', status: 'read', error: null }]);
    expect(asked[0]!.document).toEqual({
      filename: 'scan.pdf',
      data: Buffer.from(scan).toString('base64')
    });
    const brand = byCode(items)['brand']!;
    expect(brand).toMatchObject({
      value: 'Nordkap',
      source: { asset_id: sheet, name: 'scan.pdf', evidence: 'Brand: Nordkap' }
    });
    expect(JSON.stringify(brand.input)).not.toContain(asked[0]!.document!.data);
    expect(JSON.stringify(brand.input)).toContain('PDF of the file');
  });

  it('reports a provider failure for a scan and continues to the next file', async () => {
    await configureOpenRouter();
    failScan = true;
    await link(await upload('scan.pdf', 'application/pdf', await testScannedPdf()), 'certificate');
    await link(await upload('boot.png', 'image/png', await photo()), 'main');
    const { files, items } = await extract();
    expect(files).toMatchObject([
      {
        name: 'scan.pdf',
        status: 'pdf_failed',
        error: expect.stringContaining('PDF and context limits')
      },
      { name: 'boot.png', status: 'read' }
    ]);
    expect(items.map(item => item.attribute.code).sort()).toEqual(['brand', 'colour']);
  });

  it('extracts scans in a background job', async () => {
    await configureOpenRouter();
    const sheet = await upload('scan.pdf', 'application/pdf', await testScannedPdf());
    await link(sheet, 'certificate');
    const started = await json<Run>(
      call('POST', `${base}/ai/extract`, { selection: { entity_type_id: typeId, ids: [recordId] } })
    );
    await runJobs(createExtractJob(db, { config: config.ai, model, storage }));
    const run = await json<Run>(call('GET', `${base}/transfers/runs/${started.id}`));
    expect(run.progress).toMatchObject({ done: 1, changed: 1, failed: 0 });
    const open = await json<{ items: AiProposal[] }>(call('GET', `${base}/ai/proposals`));
    expect(byCode(open.items)['brand']).toMatchObject({
      value: 'Nordkap',
      source: { asset_id: sheet }
    });
  });

  it('reads documents first, and proposes each value with the file it came from', async () => {
    const image = await upload('boot.png', 'image/png', await photo());
    await link(image, 'main');
    const sheet = await upload('sheet.pdf', 'application/pdf', testPdf(['Brand: Nordkap']));
    await link(sheet, 'certificate');

    const { items, files } = await extract();
    expect(files.map(file => [file.name, file.status])).toEqual([
      ['sheet.pdf', 'read'],
      ['boot.png', 'read']
    ]);
    const found = byCode(items);
    expect(found['brand']).toMatchObject({
      value: 'Nordkap',
      source: { asset_id: sheet, name: 'sheet.pdf', evidence: 'Brand: Nordkap' }
    });
    expect(found['weight']).toMatchObject({
      value: { amount: 2, unit: 'kg' },
      source: { asset_id: sheet }
    });
    expect(found['colour']).toMatchObject({ value: 'Red', source: { asset_id: image } });
    expect(asked[0]!.prompt).toContain('Brand: Nordkap');
    expect(asked[1]!.images).toHaveLength(1);
    // The image is asked only for what the document did not tell
    expect(asked[1]!.prompt).not.toContain('"code":"brand"');
    // The text of the file is not kept with the value
    expect(JSON.stringify(found['brand']!.input)).not.toContain('Brand: Nordkap');

    expect((await review('proposals', [found['brand']!.id])).results[0]).toMatchObject({
      status: 'accepted'
    });
    const accepted = await json<{ items: AiProposal[] }>(
      call('GET', `${base}/ai/proposals?status=accepted&entity_id=${recordId}`)
    );
    expect(accepted.items[0]!.source).toMatchObject({ asset_id: sheet });
  });

  it('reads what a variant inherits, but not what it hides', async () => {
    const { default_family_id: family } = (
      await json<{ id: string; default_family_id: string }[]>(call('GET', `${base}/entity-types`))
    )[0]!;
    const definition = await json<{ id: string }>(
      call('POST', `${base}/families/${family}/variant-definitions`, {
        code: 'by_colour',
        label: 'By colour',
        levels: [{ axes: [attributeIds['colour']], attributes: [] }]
      })
    );
    const create = async (body: object) =>
      (
        await json<{ id: string }>(
          call('POST', `${base}/entities`, { entity_type_id: typeId, ...body })
        )
      ).id;
    recordId = await create({ variant_definition_id: definition.id });
    const variant = await create({
      parent_id: recordId,
      axis_values: { [attributeIds['colour']!]: 'Red' }
    });
    const sheet = await upload('sheet.pdf', 'application/pdf', testPdf(['Brand: Nordkap']));
    const linked = await link(sheet, 'certificate');
    const of = () =>
      json<Extraction>(
        call('POST', `${base}/entities/${variant}/ai/extract`, { missing_only: false })
      );
    // Only brand can be set on a variant; the rest is of the model
    expect((await of()).items.map(item => item.source)).toMatchObject([{ asset_id: sheet }]);

    await json(call('PUT', `${base}/entities/${variant}/assets/${linked.id}/hidden`));
    expect((await of()).files).toEqual([]);
  });

  it('leaves attributes with a value alone unless asked, and reports unreadable files', async () => {
    await json(
      call('PUT', `${base}/entities/${recordId}/values/${attributeIds['brand']}/*/*/*`, {
        value: 'By hand'
      })
    );
    await link(await upload('scan.pdf', 'application/pdf', testPdf([])), 'certificate');
    await link(await upload('boot.png', 'image/png', await photo()), 'main');

    const { items, files } = await extract();
    expect(files.map(file => [file.name, file.status])).toEqual([
      ['scan.pdf', 'no_text'],
      ['boot.png', 'read']
    ]);
    expect(files[0]!.error).toContain('cannot read scanned PDFs');
    expect(asked.every(request => request.document === undefined)).toBe(true);
    expect(items.map(item => item.attribute.code)).toEqual(['colour']);

    const all = await extract({ missing_only: false, attribute_ids: [attributeIds['brand']] });
    expect(all.items.map(item => item.value)).toEqual(['From image']);
  });

  it('writes localizable values at the chosen locale, and reads its version of a document', async () => {
    await json(
      call('POST', `${base}/attributes`, {
        code: 'material',
        label: 'Material',
        type: 'text',
        localizable: true,
        group_ids: [(await db.attributes.listMemberships('default'))[0]!.group_id],
        config: {}
      })
    );
    await json(call('POST', `${base}/locales`, { code: 'sv-SE', label: 'Swedish' }));
    const sheet = await upload('sheet.pdf', 'application/pdf', testPdf(['Main file']));
    await link(sheet, 'certificate');
    const version = await app.request(`/api${base}/assets/${sheet}/locale-files/version/sv-SE`, {
      method: 'PUT',
      headers: { 'content-type': 'application/pdf', cookie },
      body: new Uint8Array(testPdf(['Language version']))
    });
    expect(version.ok).toBe(true);
    answered = [{ code: 'material', value: 'Leather' }];

    const { items } = await extract({ locale: 'sv-SE' });
    expect(items).toMatchObject([{ locale: 'sv-SE', value: 'Leather' }]);
    expect(asked[0]!.prompt).toContain('Language version');
    expect(
      (await call('POST', `${base}/entities/${recordId}/ai/extract`, { locale: 'xx' })).status
    ).toBe(400);
  });

  it('asks nothing when the record has no files to read', async () => {
    expect(await extract()).toEqual({ items: [], files: [] });
    expect(asked).toEqual([]);
  });

  it('extracts for many records in a job', async () => {
    await link(await upload('scan.pdf', 'application/pdf', testPdf([])), 'certificate');
    await link(await upload('boot.png', 'image/png', await photo()), 'main');
    const started = await json<Run>(
      call('POST', `${base}/ai/extract`, {
        selection: { entity_type_id: typeId, ids: [recordId] }
      })
    );
    await runJobs(createExtractJob(db, { config: config.ai, model, storage }));
    const run = await json<Run>(call('GET', `${base}/transfers/runs/${started.id}`));
    expect(run).toMatchObject({
      kind: 'bulk',
      status: 'succeeded',
      name: 'Extract attributes for 1 record',
      ai_extraction: true,
      progress: { total: 1, done: 1, changed: 1, failed: 1 }
    });
    expect(await json(call('GET', `${base}/transfers/runs/${started.id}/errors`))).toMatchObject({
      items: [
        {
          code: 'unreadable_file',
          message: expect.stringContaining('scan.pdf: The PDF has no text layer')
        }
      ]
    });
    const open = await json<{ items: AiProposal[] }>(call('GET', `${base}/ai/proposals`));
    expect(open.items.map(item => item.attribute.code).sort()).toEqual(['brand', 'colour']);
  });
});

describe('tagging images', () => {
  const tagsOf = async (id: string) =>
    (await json<{ tags: string[] }>(call('GET', `${base}/assets/${id}`))).tags;

  it('proposes tags, and adds those accepted', async () => {
    const image = await upload('boot.png', 'image/png', await photo());
    const { items } = await json<{ items: AiTagProposal[] }>(
      call('POST', `${base}/assets/${image}/ai/tags`)
    );
    expect(items.map(item => item.tag)).toEqual(['boot', 'red']);
    expect(await tagsOf(image)).toEqual([]);

    await review('tag-proposals', [items[0]!.id]);
    await review('tag-proposals', [items[1]!.id], 'reject');
    expect(await tagsOf(image)).toEqual(['boot']);
    expect((await review('tag-proposals', [items[0]!.id])).results[0]!.status).toBe('failed');
  });

  it('refuses what is not an image', async () => {
    const sheet = await upload('sheet.pdf', 'application/pdf', testPdf(['x']));
    expect((await call('POST', `${base}/assets/${sheet}/ai/tags`)).status).toBe(400);
  });

  it('tags the images of a selection in a job', async () => {
    const image = await upload('boot.png', 'image/png', await photo());
    const sheet = await upload('sheet.pdf', 'application/pdf', testPdf(['x']));
    const started = await json<Run>(call('POST', `${base}/ai/tags`, { asset_ids: [image, sheet] }));
    await runJobs(createTagJob(db, { config: config.ai, model, storage }));
    const run = await json<Run>(call('GET', `${base}/transfers/runs/${started.id}`));
    expect(run).toMatchObject({
      status: 'succeeded',
      name: 'Suggest tags for 1 image',
      ai_tagging: true,
      progress: { total: 1, done: 1, changed: 1, failed: 0 }
    });
    const open = await json<{ items: AiTagProposal[] }>(call('GET', `${base}/ai/tag-proposals`));
    expect(open.items).toHaveLength(2);
  });
});

/** The session cookie of a new user with a role, limited to the locales when there are any. */
const signedIn = async (username: string, role: string, locales: string[]) => {
  const user = await db.auth.createUser({
    id: randomUUID(),
    username,
    email: null,
    display_name: username,
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.workspaces.setMemberGrants(
    'default',
    user.id,
    [{ role_id: role, catalogs: [], locales, attribute_groups: [] }],
    now
  );
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  return login.headers
    .getSetCookie()
    .map(c => c.split(';')[0])
    .join('; ');
};

describe('alt text for images', () => {
  const alt = (linkId: string, locale: string, who = cookie) =>
    app.request(`/api${base}/entities/${recordId}/assets/${linkId}/alt/${locale}/ai`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: who }
    });

  const decide = (
    linkId: string,
    locale: string,
    proposal: string,
    decision: 'accept' | 'reject'
  ) =>
    call('POST', `${base}/entities/${recordId}/assets/${linkId}/alt/${locale}/ai/${proposal}`, {
      decision
    });

  const open = async () =>
    (
      await json<{ items: AiAltProposal[] }>(
        call('GET', `${base}/entities/${recordId}/ai/alt-proposals`)
      )
    ).items;

  const altOf = async () =>
    (
      await json<{ id: string; alt: Record<string, string> }[]>(
        call('GET', `${base}/entities/${recordId}/assets`)
      )
    ).find(item => item.id === linkId)?.alt;

  let linkId: string;

  beforeEach(async () => {
    for (const [code, label] of [
      ['en', 'English'],
      ['sv-SE', 'Swedish']
    ]) {
      await json(call('POST', `${base}/locales`, { code, label }));
    }
    linkId = (await link(await upload('boot.png', 'image/png', await photo()), 'main')).id;
  });

  it('proposes alt text in the locale, and sets it when accepted', async () => {
    const response = await alt(linkId, 'sv-SE');
    expect(response.status).toBe(200);
    const proposal = (await response.json()) as AiAltProposal;
    expect(proposal).toMatchObject({
      link: linkId,
      locale: 'sv-SE',
      text: 'A red leather boot',
      status: 'proposed',
      can_review: true
    });
    const prompt = asked.at(-1)!;
    expect(prompt.system).toContain('Swedish (sv-SE)');
    expect(prompt.images).toHaveLength(1);
    expect((await altOf()) ?? {}).toEqual({});

    expect((await decide(linkId, 'sv-SE', proposal.id, 'accept')).status).toBe(200);
    expect(await altOf()).toEqual({ 'sv-SE': 'A red leather boot' });
    expect(await json(call('GET', `${base}/entities/${recordId}/history?source=ai`))).toMatchObject(
      { total: 1, items: [{ source: 'ai:llm', change_count: 1 }] }
    );
    expect(await open()).toEqual([]);
    expect((await decide(linkId, 'sv-SE', proposal.id, 'accept')).status).toBe(409);
  });

  it('leaves the alt text as it is when rejected', async () => {
    await json(
      call('PUT', `${base}/entities/${recordId}/assets/${linkId}/alt/en`, { text: 'Own' })
    );
    const proposal = (await (await alt(linkId, 'en')).json()) as AiAltProposal;
    expect((await decide(linkId, 'en', proposal.id, 'reject')).status).toBe(200);
    expect(await altOf()).toEqual({ en: 'Own' });
  });

  it('tells the model the alt text of other locales', async () => {
    await json(
      call('PUT', `${base}/entities/${recordId}/assets/${linkId}/alt/en`, { text: 'Own' })
    );
    await alt(linkId, 'sv-SE');
    expect(asked.at(-1)!.prompt).toContain('{"en":"Own"}');
  });

  it('replaces the open proposal when asked again', async () => {
    const first = (await (await alt(linkId, 'en')).json()) as AiAltProposal;
    const second = (await (await alt(linkId, 'en')).json()) as AiAltProposal;
    expect((await open()).map(item => item.id)).toEqual([second.id]);
    expect((await decide(linkId, 'en', first.id, 'accept')).status).toBe(409);
  });

  it('refuses a document, an unknown locale and a proposal of another locale', async () => {
    const sheet = (
      await link(await upload('sheet.pdf', 'application/pdf', testPdf(['x'])), 'certificate')
    ).id;
    expect((await alt(sheet, 'en')).status).toBe(400);
    expect((await alt(linkId, 'xx')).status).toBe(404);
    const proposal = (await (await alt(linkId, 'en')).json()) as AiAltProposal;
    expect((await decide(linkId, 'sv-SE', proposal.id, 'accept')).status).toBe(404);
  });

  it('is for those who may edit the locale', async () => {
    const translator = await signedIn('translator', 'editor', ['sv-SE']);
    const viewer = await signedIn('viewer', 'viewer', []);
    expect((await alt(linkId, 'en', translator)).status).toBe(403);
    expect((await alt(linkId, 'sv-SE', viewer)).status).toBe(403);
    expect((await alt(linkId, 'sv-SE', translator)).status).toBe(200);
  });
});

describe('default alt text for images', () => {
  let image: string;

  beforeEach(async () => {
    for (const [code, label] of [
      ['en', 'English'],
      ['sv-SE', 'Swedish'],
      ['de', 'German']
    ]) {
      await json(call('POST', `${base}/locales`, { code, label }));
    }
    // Linked to no record
    image = await upload('boot.png', 'image/png', await photo());
  });

  const suggest = (asset: string, locale: string, who = cookie) =>
    app.request(`/api${base}/assets/${asset}/alt/${locale}/ai`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: who }
    });
  const suggested = (locale: string) => json<AiDefaultAltProposal>(suggest(image, locale));
  const decide = (locale: string, proposal: string, decision: 'accept' | 'reject', asset = image) =>
    call('POST', `${base}/assets/${asset}/alt/${locale}/ai/${proposal}`, { decision });
  const open = async () =>
    (
      await json<{ items: AiDefaultAltProposal[] }>(
        call('GET', `${base}/assets/${image}/ai/alt-proposals`)
      )
    ).items.map(item => item.id);
  const setDefault = (locale: string, text: string) =>
    json(call('PUT', `${base}/assets/${image}/alt/${locale}`, { text }));
  const defaults = async () =>
    (await json<{ default_alt: Record<string, string> }>(call('GET', `${base}/assets/${image}`)))
      .default_alt;

  it('proposes the text for an image no record links, and sets it when accepted', async () => {
    const proposal = await suggested('sv-SE');
    expect(proposal).toMatchObject({
      asset_id: image,
      locale: 'sv-SE',
      text: 'A red leather boot',
      status: 'proposed',
      can_review: true
    });
    expect(asked.at(-1)!.system).toContain('Swedish (sv-SE)');
    expect(asked.at(-1)!.images).toHaveLength(1);
    expect(asked.at(-1)!.prompt).not.toContain('Record');
    expect(await defaults()).toEqual({});
    expect(await open()).toEqual([proposal.id]);

    expect((await decide('sv-SE', proposal.id, 'accept')).status).toBe(200);
    expect(await defaults()).toEqual({ 'sv-SE': 'A red leather boot' });
    expect(await open()).toEqual([]);
    expect((await decide('sv-SE', proposal.id, 'accept')).status).toBe(409);
  });

  it('leaves the text as it is when rejected', async () => {
    await setDefault('en', 'Own');
    const proposal = await suggested('en');
    expect((await decide('en', proposal.id, 'reject')).status).toBe(200);
    expect(await defaults()).toEqual({ en: 'Own' });
    expect(await open()).toEqual([]);
  });

  it('replaces the open proposal when asked again, and drops it with the file', async () => {
    const first = await suggested('en');
    const second = await suggested('en');
    expect(await open()).toEqual([second.id]);
    expect((await decide('en', first.id, 'accept')).status).toBe(409);

    const replaced = await app.request(`/api${base}/assets/${image}/file`, {
      method: 'PUT',
      headers: { 'content-type': 'image/png', cookie },
      body: new Uint8Array(await photo())
    });
    expect(replaced.status, await replaced.clone().text()).toBe(200);
    expect(await open()).toEqual([]);
    expect((await decide('en', second.id, 'accept')).status).toBe(409);
  });

  it('refuses a document, an unknown locale and a proposal of another image or locale', async () => {
    const sheet = await upload('sheet.pdf', 'application/pdf', testPdf(['x']));
    expect((await suggest(sheet, 'en')).status).toBe(400);
    expect((await suggest(image, 'xx')).status).toBe(404);
    const proposal = await suggested('en');
    expect((await decide('sv-SE', proposal.id, 'accept')).status).toBe(404);
    expect((await decide('en', proposal.id, 'accept', sheet)).status).toBe(404);
    expect(await open()).toEqual([proposal.id]);
  });

  it('is for those who may edit the locale, and tells the model only what they may read', async () => {
    await setDefault('en', 'Own');
    await setDefault('de', 'Eigener');
    await suggested('sv-SE');
    expect(asked.at(-1)!.prompt).toContain('"en":"Own"');
    expect(asked.at(-1)!.prompt).toContain('"de":"Eigener"');

    const english = await suggested('en');
    const translator = await signedIn('translator', 'editor', ['sv-SE', 'de']);
    const viewer = await signedIn('viewer', 'viewer', []);
    expect((await suggest(image, 'en', translator)).status).toBe(403);
    expect((await suggest(image, 'sv-SE', viewer)).status).toBe(403);
    expect((await suggest(image, 'sv-SE', translator)).status).toBe(200);
    expect(asked.at(-1)!.prompt).toContain('"de":"Eigener"');
    expect(asked.at(-1)!.prompt).not.toContain('Own');

    const as = (who: string, method: string, path: string, body?: unknown) =>
      app.request(`/api${base}/assets/${image}/${path}`, {
        method,
        headers: { 'content-type': 'application/json', cookie: who },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
    const listed = await json<{ items: AiDefaultAltProposal[] }>(
      as(translator, 'GET', 'ai/alt-proposals')
    );
    expect(listed.items.map(item => item.locale)).toEqual(['sv-SE']);
    const refused = await as(translator, 'POST', `alt/en/ai/${english.id}`, { decision: 'accept' });
    expect(refused.status).toBe(403);
  });
});

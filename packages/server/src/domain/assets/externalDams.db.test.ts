import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadExternalConnectorConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { FileNotFoundError, streamOf } from '../../storage/fileStorage';
import {
  type ExternalConnectorEnv,
  listExternalDams
} from '../externalConnectors/externalConnector';
import { DownloadFailed } from '../externalConnectors/sandbox/hostFetch';
import type { SandboxEntry } from '../externalConnectors/sandbox/protocol';
import { PermanentJobError } from '../jobs/jobRetry';
import { openAssetFile } from './assetOriginal';
import { connectedDam, DamNotFound, getDamAsset, searchDam } from './damService';

const now = new Date();
const code = 'sandbox.files';
const MAX = 1000;

let db: DatabaseAdapter;
let calls: { entry: SandboxEntry; input: unknown }[];
let answers: Partial<Record<SandboxEntry, unknown>>;
let downloads: { url: string; headers?: Record<string, string> }[];
let file: () => Promise<ReadableStream<Uint8Array>>;

const env: ExternalConnectorEnv = {
  config: loadExternalConnectorConfig({}),
  run: async run => {
    calls.push({ entry: run.entry!, input: run.input });
    return { page: answers[run.entry!], logs: [] } as never;
  },
  download: async request => {
    downloads.push(request);
    return file();
  }
};

const access = () => ({ db, external: env, maxFileBytes: MAX });

const install = async (manifest: { directions?: string[]; dam_preview?: boolean } = {}) => {
  const bundleId = randomUUID();
  await db.externalConnectors.insertBundle({
    id: bundleId,
    workspace_id: 'default',
    code: 'files',
    version: '1',
    content_hash: randomUUID(),
    manifest: {
      manifest_version: 1,
      code: 'files',
      label: 'Files',
      version: '1',
      directions: (manifest.directions ?? ['dam']) as never,
      ...(manifest.dam_preview ? { dam_preview: true } : {}),
      allowed_hosts: ['dam.example.com'],
      config_fields: []
    },
    source: '',
    created_at: now
  });
  await db.externalConnectors.saveInstallation({
    id: randomUUID(),
    workspace_id: 'default',
    code: 'files',
    bundle_id: bundleId,
    enabled: true,
    approved_hosts: ['dam.example.com'],
    config: { url: 'https://dam.example.com' },
    credential_encrypted: null,
    created_at: now,
    updated_at: now
  });
};

const info = { id: 'a1', name: 'front.png', content_type: 'image/png', size: 10, revision: '1' };

const textOf = async (stream: ReadableStream<Uint8Array>) =>
  new TextDecoder().decode(Buffer.concat(await Array.fromAsync(stream)));

beforeEach(async () => {
  db = await createTestDatabase();
  calls = [];
  answers = {};
  downloads = [];
  file = async () => streamOf(new TextEncoder().encode('bytes'));
});

afterEach(() => db.core.close());

describe('DAMs of sandboxed bundles', () => {
  it('lists the enabled installations with the direction dam', async () => {
    expect(await listExternalDams(db, 'default')).toEqual([]);
    await install({ dam_preview: true });
    expect(await listExternalDams(db, 'default')).toEqual([
      { code, label: 'Files', preview: true }
    ]);
    expect(await listExternalDams(db, 'other')).toEqual([]);
  });

  it('does not find a bundle without the direction', async () => {
    await install({ directions: ['pull'] });
    expect(await listExternalDams(db, 'default')).toEqual([]);
    await expect(connectedDam(access(), code, 'default')).rejects.toBeInstanceOf(DamNotFound);
  });

  it('is not found without the sandbox', async () => {
    await install();
    await expect(connectedDam({ db, maxFileBytes: MAX }, code, 'default')).rejects.toBeInstanceOf(
      DamNotFound
    );
  });

  it('searches and validates the assets like those of plugins', async () => {
    await install();
    answers.search = { assets: [info], next_cursor: 'c2' };
    const connected = await connectedDam(access(), code, 'default');
    const page = await searchDam(db, connected, 'default', { text: 'front', cursor: 'c1' });
    expect(page.items.map(item => item.external_id)).toEqual(['a1']);
    expect(page.next_cursor).toBe('c2');
    expect(calls[0]).toMatchObject({
      entry: 'search',
      input: { text: 'front', cursor: 'c1', config: { url: 'https://dam.example.com' } }
    });
    answers.search = { assets: [{ id: 'a1' }] };
    await expect(searchDam(db, connected, 'default', {})).rejects.toThrow();
    answers.search = 'nonsense';
    await expect(searchDam(db, connected, 'default', {})).rejects.toThrow();
  });

  it('gets an asset, or null when it is gone', async () => {
    await install();
    const connected = await connectedDam(access(), code, 'default');
    answers.get = info;
    expect((await getDamAsset(connected, 'a1'))?.name).toBe('front.png');
    answers.get = null;
    expect(await getDamAsset(connected, 'a1')).toBeNull();
  });

  it('reads a file from the descriptor, downloaded by the host', async () => {
    await install();
    answers.read = { url: 'https://dam.example.com/a1/file', headers: { 'x-a': '1' } };
    const { dam, context } = await connectedDam(access(), code, 'default');
    expect(await textOf(await dam.read('a1', context()))).toBe('bytes');
    expect(downloads).toEqual([
      { url: 'https://dam.example.com/a1/file', headers: { 'x-a': '1' } }
    ]);
  });

  it('opens the original of a linked asset', async () => {
    await install();
    answers.read = { url: 'https://dam.example.com/a1/file' };
    const stream = await openAssetFile(
      'unused' as never,
      'default',
      {
        file_key: '',
        dam: { connector: code, external_id: 'a1', missing: false } as never
      },
      access()
    );
    expect(await textOf(stream)).toBe('bytes');
  });

  it('treats a file that is gone as not found', async () => {
    await install();
    answers.read = { url: 'https://dam.example.com/a1/file' };
    file = async () => {
      throw new DownloadFailed('gone', 404);
    };
    const { dam, context } = await connectedDam(access(), code, 'default');
    await expect(dam.read('a1', context())).rejects.toBeInstanceOf(FileNotFoundError);
  });

  it('refuses a descriptor of the wrong shape or of a file that is too large', async () => {
    await install();
    const { dam, context } = await connectedDam(access(), code, 'default');
    answers.read = { href: 'https://dam.example.com/a1/file' };
    await expect(dam.read('a1', context())).rejects.toBeInstanceOf(PermanentJobError);
    answers.read = { url: 'https://dam.example.com/a1/file', size: MAX + 1 };
    await expect(dam.read('a1', context())).rejects.toBeInstanceOf(PermanentJobError);
    expect(downloads).toEqual([]);
  });

  it('previews only when the manifest says it can', async () => {
    await install();
    expect((await connectedDam(access(), code, 'default')).dam.preview).toBeUndefined();
  });

  it('previews from the descriptor, or null for none', async () => {
    await install({ dam_preview: true });
    const { dam, context } = await connectedDam(access(), code, 'default');
    answers.preview = { url: 'https://dam.example.com/a1/preview', content_type: 'image/png' };
    const preview = await dam.preview!('a1', context());
    expect(preview?.content_type).toBe('image/png');
    expect(await textOf(preview!.body)).toBe('bytes');
    answers.preview = null;
    expect(await dam.preview!('a1', context())).toBeNull();
  });
});

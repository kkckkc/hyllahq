import { externalConnectorManifestSchema } from '@hyllahq/api-types/externalConnectorsContract';
import { describe, expect, it } from 'vitest';

describe('manifest of a dam bundle', () => {
  const manifest = {
    manifest_version: 1,
    code: 'files',
    label: 'Files',
    version: '1',
    directions: ['dam'],
    allowed_hosts: ['dam.example.com']
  };

  it('needs nothing but the direction', () => {
    expect(externalConnectorManifestSchema.safeParse(manifest).success).toBe(true);
  });

  it('may say that it has previews', () => {
    const parsed = externalConnectorManifestSchema.parse({ ...manifest, dam_preview: true });
    expect(parsed.dam_preview).toBe(true);
  });
});

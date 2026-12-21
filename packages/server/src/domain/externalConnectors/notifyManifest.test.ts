import { externalConnectorManifestSchema } from '@hyllahq/api-types/externalConnectorsContract';
import { describe, expect, it } from 'vitest';

const manifest = {
  manifest_version: 1,
  code: 'chat',
  label: 'Chat',
  version: '1',
  directions: ['notify'],
  allowed_hosts: []
};

describe('manifest of a notify bundle', () => {
  it('declares its channels', () => {
    expect(externalConnectorManifestSchema.safeParse(manifest).success).toBe(false);
    expect(externalConnectorManifestSchema.safeParse({ ...manifest, channels: [] }).success).toBe(
      false
    );
    expect(
      externalConnectorManifestSchema.safeParse({
        ...manifest,
        channels: [{ code: 'team', label: 'Team' }]
      }).success
    ).toBe(true);
  });
});

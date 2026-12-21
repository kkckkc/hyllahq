import { externalConnectorManifestSchema } from '@hyllahq/api-types/externalConnectorsContract';
import { describe, expect, it } from 'vitest';

describe('manifest of a spellcheck bundle', () => {
  it('needs nothing but the direction', () => {
    expect(
      externalConnectorManifestSchema.safeParse({
        manifest_version: 1,
        code: 'words',
        label: 'Words',
        version: '1',
        directions: ['spellcheck'],
        allowed_hosts: []
      }).success
    ).toBe(true);
  });
});

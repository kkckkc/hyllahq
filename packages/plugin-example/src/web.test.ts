import { installPlugins } from '@hyllahq/web/plugins';
import { widgetOf } from '@hyllahq/web/attributeTypes/registry';
import { describe, expect, it } from 'vitest';
import { exampleWebPlugin } from './web';

describe('the web half of the example plugin', () => {
  it('installs a widget that edits its type in the grid', () => {
    installPlugins([exampleWebPlugin]);
    const { grid } = widgetOf('example.dimensions');
    expect(grid?.draftOf('30 x 20 x 10', {})).toEqual({
      kind: 'custom',
      value: { length: 30, width: 20, height: 10 }
    });
    expect(grid?.check?.('big', {})).toContain('not dimensions');
  });
});

import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { carbonFootprintType } from '@hyllahq/api-types/attributeTypes/fixtureType';
import { describe, expect, it } from 'vitest';
import { configFrom, draftFrom } from '../attributes/attributeDraft';
import { isGridEditable } from '../catalog/grid/recordGrid';
import { changeFromDraft, draftFromValue } from '../catalog/valueDraft';
import { cellGrid, customDrafts, customSettings } from './custom';
import { registerAttributeWidget, widgetOf } from './registry';
import { typeLabel } from '../i18n/labels';

const attribute = (type: string, config: Record<string, unknown> = {}) =>
  ({ type, config, labels: {}, group_ids: [], own_sources: null }) as unknown as Attribute;

registerAttributeWidget('dpp', carbonFootprintType, {
  Input: () => null,
  ...customDrafts,
  settings: customSettings,
  sample: () => ['4.2', 'kg'],
  grid: cellGrid(carbonFootprintType)
});

describe('the widget of a plugin type', () => {
  const footprint = attribute('dpp.carbon_footprint', { max_kg: 10 });

  it('edits the value and the settings as they are', () => {
    const value = { kg: 4.2, method: 'ISO' };
    expect(changeFromDraft(footprint, draftFromValue(footprint, value))).toEqual({
      action: 'set',
      value
    });
    expect(changeFromDraft(footprint, draftFromValue(footprint, undefined))).toEqual({
      action: 'clear'
    });
    expect(configFrom(draftFrom(footprint))).toEqual({ max_kg: 10 });
    expect(typeLabel(footprint.type)).toBe('Carbon footprint');
  });

  it('is edited in the grid through its CSV cells', () => {
    const grid = widgetOf(footprint.type).grid!;
    expect(isGridEditable(footprint)).toBe(true);
    expect(grid.textOf({ kg: 4.2, method: 'ISO' }, {})).toBe('4.2 ISO');
    expect(grid.draftOf('4.2 ISO', {})).toEqual({
      kind: 'custom',
      value: { kg: 4.2, method: 'ISO' }
    });
    expect(grid.check?.('plenty', {})).toContain('not a footprint');
  });

  it('shows a type that is not installed without editing it in the grid', () => {
    const gone = attribute('gone.type', { kept: true });
    expect(isGridEditable(gone)).toBe(false);
    expect(typeLabel(gone.type)).toBe('gone.type');
    expect(configFrom(draftFrom(gone))).toEqual({ kept: true });
  });
});

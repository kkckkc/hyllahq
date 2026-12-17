import { describe, expect, it } from 'vitest';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { classifyRefusal } from './classificationService';

const at = new Date(Date.UTC(2026, 0, 1));
const entity = (overrides: Partial<EntityDb> = {}): EntityDb => ({
  id: 'e1',
  workspace_id: 'default',
  entity_type_id: 'product',
  family_id: 'default',
  parent_id: null,
  variant_definition_id: null,
  axis_key: null,
  status: 'draft',
  created_at: at,
  updated_at: at,
  ...overrides
});

describe('classifyRefusal', () => {
  it('allows a record without variants', () => {
    expect(classifyRefusal(entity(), ['category', 'family'])).toBeNull();
  });

  it('refuses a variant', () => {
    expect(classifyRefusal(entity({ parent_id: 'root' }), ['category'])).toMatch(/top/);
  });

  it('refuses only a family for a tree with a variant definition', () => {
    const root = entity({ variant_definition_id: 'sizes' });
    expect(classifyRefusal(root, ['family'])).toMatch(/variant definition/);
    expect(classifyRefusal(root, ['category', 'family'])).toBeNull();
  });
});

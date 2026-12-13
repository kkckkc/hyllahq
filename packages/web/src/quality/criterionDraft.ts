import type { QualityCriterion, QualityCriterionInput } from '@hyllahq/api-types/qualityContract';
import type { CriterionKind } from '@hyllahq/api-types/quality';

export type CriterionDraft = {
  kind: CriterionKind;
  /** '' for every channel */
  channel: string;
  weight: number | null;
  attributeId: string;
  attributeIds: string[];
  min: number | null;
  max: number | null;
  unit: 'characters' | 'words';
  roleCode: string;
};

export const emptyDraft: CriterionDraft = {
  kind: 'completeness',
  channel: '',
  weight: 1,
  attributeId: '',
  attributeIds: [],
  min: null,
  max: null,
  unit: 'words',
  roleCode: ''
};

export const draftOf = (criterion: QualityCriterion): CriterionDraft => {
  const draft = {
    ...emptyDraft,
    kind: criterion.kind,
    channel: criterion.channel ?? '',
    weight: criterion.weight
  };
  switch (criterion.kind) {
    case 'text_length':
      return {
        ...draft,
        attributeId: criterion.config.attribute_id,
        min: criterion.config.min ?? null,
        max: criterion.config.max ?? null,
        unit: criterion.config.unit
      };
    case 'image_count':
      return { ...draft, min: criterion.config.min, roleCode: criterion.config.role_code ?? '' };
    case 'spelling':
      return { ...draft, attributeIds: criterion.config.attribute_ids };
    default:
      return draft;
  }
};

/** The criterion a draft stands for; null while something it needs is left out. */
export const criterionOf = (draft: CriterionDraft): QualityCriterionInput | null => {
  const { kind, weight, min, max } = draft;
  if (weight === null) return null;
  const base = { weight, channel: draft.channel === '' ? null : draft.channel };
  switch (kind) {
    case 'text_length':
      if (draft.attributeId === '' || (min === null && max === null)) return null;
      return {
        ...base,
        kind,
        config: {
          attribute_id: draft.attributeId,
          unit: draft.unit,
          ...(min === null ? {} : { min }),
          ...(max === null ? {} : { max })
        }
      };
    case 'image_count':
      return {
        ...base,
        kind,
        config: {
          min: min ?? 1,
          ...(draft.roleCode === '' ? {} : { role_code: draft.roleCode })
        }
      };
    case 'spelling':
      return { ...base, kind, config: { attribute_ids: draft.attributeIds } };
    default:
      return { ...base, kind, config: {} };
  }
};

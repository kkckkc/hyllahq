import type { QualityCell, QualityCriterion } from '@hyllahq/api-types/qualityContract';
import { criterionKindLabels } from '@hyllahq/api-types/quality';

type Names = {
  attribute: (id: string) => string;
  role: (code: string) => string;
};

/** What a criterion asks for, in a few words. */
export const describeCriterion = (criterion: QualityCriterion, names: Names): string => {
  const label = criterionKindLabels[criterion.kind];
  switch (criterion.kind) {
    case 'text_length': {
      const { attribute_id, min, max, unit } = criterion.config;
      const range =
        min !== undefined && max !== undefined
          ? `${min}–${max}`
          : min !== undefined
            ? `at least ${min}`
            : `at most ${max}`;
      return `${label}: ${names.attribute(attribute_id)}, ${range} ${unit}`;
    }
    case 'image_count': {
      const { min, role_code } = criterion.config;
      const role = role_code === undefined ? '' : ` in ${names.role(role_code)}`;
      return `${label}: at least ${min}${role}`;
    }
    case 'spelling': {
      const { attribute_ids } = criterion.config;
      return attribute_ids.length === 0
        ? `${label}: all text`
        : `${label}: ${attribute_ids.map(names.attribute).join(', ')}`;
    }
    default:
      return label;
  }
};

/** The criteria of a cell that lost points, with the attributes that caused it. */
export const failedCriteria = (cell: QualityCell, attribute: (id: string) => string) =>
  cell.criteria
    .filter(result => result.fraction !== null && result.fraction < 1)
    .map(result => {
      const label = criterionKindLabels[result.kind];
      return {
        id: result.criterion_id,
        text:
          result.attribute_ids.length === 0
            ? label
            : `${label}: ${result.attribute_ids.map(attribute).join(', ')}`
      };
    });

/** Why a cell's spelling is not judged; undefined when it is. */
export const spellingNote = (cell: QualityCell, checker: string): string | undefined => {
  const statuses = cell.criteria
    .filter(result => result.kind === 'spelling')
    .map(result => result.status);
  if (statuses.includes('unavailable')) {
    return 'The spell checker could not be reached; it is tried again later.';
  }
  if (!statuses.includes('unsupported')) return undefined;
  return checker === 'none'
    ? 'Spelling is not checked: no spell checker is configured.'
    : 'Spelling is not checked for this language.';
};

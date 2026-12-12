import type { BulkSkipReason } from '@hyllahq/api-types/bulkActionsContract';

export const SKIP_LABELS: Record<BulkSkipReason, string> = {
  owned_upstream: 'owned by another source',
  not_in_family: 'not part of the family',
  other_level: 'edited at another level',
  overridden: 'variant keeps its own value',
  axis: 'variant axis',
  forbidden: 'no access',
  has_value: 'already has a value',
  unchanged: 'nothing changes',
  changed_since: 'changed since',
  missing: 'record not available'
};

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** What a preview says will happen. */
export const changeText = ({
  values,
  records,
  failed
}: {
  values: number;
  records: number;
  failed: number;
}) => {
  const change = `${count(values, 'value', 'values')} on ${count(records, 'record', 'records')} will change.`;
  return failed === 0 ? change : `${change} ${count(failed, 'record', 'records')} will be refused.`;
};

/** What the dialog says it works on, when records have been ticked or filtered. */
export const selectedText = (n: number) =>
  n === 1
    ? '1 record and its variants selected'
    : `${count(n, 'record', 'records')} and their variants selected`;

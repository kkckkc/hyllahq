import type { ConsistencyRequest } from '../ai/llmConsistency';
import { isSupported } from '../ai/llmProvider';
import { scopeKey } from '../values/valueScope';
import type { DetectorRecord, Observation } from './detectors';
import { canonical, hash } from './observations';

/** The most of one value, and of one record, the model is given. */
export const MAX_VALUE_LENGTH = 2_000;
export const MAX_RECORD_LENGTH = 8_000;

export type CheckedAttribute = {
  id: string;
  code: string;
  label: string;
  description: string;
  type: string;
  config: unknown;
};

export type ComparedValue = { observation: Observation; own: boolean };

/** A record with everything the model compares, and a hash that changes when any of it does. */
export type CheckedRecord = { id: string; values: ComparedValue[]; content_hash: string };

const order = ({ observation: o }: ComparedValue) =>
  [o.locale, o.catalog, o.channel, o.attribute_id].join('\u0000');

/** The record and its ancestors, nearest first. */
export const lineage = (records: ReadonlyMap<string, DetectorRecord>, id: string) => {
  const chain: string[] = [];
  let current: string | null | undefined = id;
  while (current && !chain.includes(current)) {
    chain.push(current);
    current = records.get(current)?.parent_id;
  }
  return chain;
};

/**
 * The records with something to compare: a value of their own, a text, and values of at least two
 * attributes, inherited ones included. The nearest value counts where several levels have one.
 */
export const recordsToCheck = (
  ids: Iterable<string>,
  records: ReadonlyMap<string, DetectorRecord>,
  attributes: ReadonlyMap<string, CheckedAttribute>,
  observations: readonly Observation[]
): CheckedRecord[] => {
  const byEntity = Map.groupBy(
    observations.filter(({ attribute_id }) =>
      isSupported(attributes.get(attribute_id)?.type ?? '')
    ),
    observation => observation.entity_id
  );
  return [...ids].flatMap(id => {
    if (!byEntity.has(id)) return [];
    const values = new Map<string, ComparedValue>();
    for (const holder of lineage(records, id)) {
      for (const observation of byEntity.get(holder) ?? []) {
        const key = `${observation.attribute_id}|${scopeKey(observation)}`;
        if (!values.has(key)) values.set(key, { observation, own: holder === id });
      }
    }
    // Shared values first, so that they are kept when a record is too long
    const compared = [...values.values()].toSorted((a, b) => (order(a) < order(b) ? -1 : 1));
    const ofAttributes = new Set(compared.map(({ observation }) => observation.attribute_id));
    const hasText = [...ofAttributes].some(attribute =>
      ['text', 'rich_text'].includes(attributes.get(attribute)!.type)
    );
    if (!hasText || ofAttributes.size < 2) return [];
    const content = compared.map(({ observation: o, own }) => [
      o.attribute_id,
      o.locale,
      o.catalog,
      o.channel,
      o.value,
      own
    ]);
    return [{ id, values: compared, content_hash: hash(canonical(content)) }];
  });
};

/** The question about some records, and the value behind each number in it. */
export const consistencyRequest = (
  batch: readonly CheckedRecord[],
  attributes: ReadonlyMap<string, CheckedAttribute>
) => {
  const numbered = new Map<number, Observation>();
  const used = new Map<string, CheckedAttribute>();
  const records = batch.map(record => {
    let length = 0;
    const values: ConsistencyRequest['records'][number]['values'] = [];
    for (const { observation, own } of record.values) {
      const attribute = attributes.get(observation.attribute_id)!;
      const { locale, catalog, channel, value } = observation;
      const truncated = typeof value === 'string' && value.length > MAX_VALUE_LENGTH;
      const given = truncated ? (value as string).slice(0, MAX_VALUE_LENGTH) : value;
      length += JSON.stringify(given).length;
      if (length > MAX_RECORD_LENGTH) break;
      const number = numbered.size + 1;
      numbered.set(number, observation);
      used.set(attribute.id, attribute);
      values.push({
        number,
        attribute: attribute.code,
        locale,
        catalog,
        channel,
        value: given,
        truncated,
        own
      });
    }
    return { values };
  });
  const request: ConsistencyRequest = {
    attributes: [...used.values()].map(({ code, label, description, type, config }) => ({
      code,
      label,
      description,
      type,
      config
    })),
    records
  };
  return { request, numbered };
};

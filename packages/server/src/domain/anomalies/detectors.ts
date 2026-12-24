import { scopeKey } from '../values/valueScope';
import type { AnomalyDetail, AnomalyKind } from '@hyllahq/api-types/anomaliesContract';
import {
  convertMeasurement,
  isMeasurementFamily,
  type MeasurementFamily,
  normalizeMeasurement,
  unitsInFamily
} from '@hyllahq/api-types/measurementUnits';

/** Fewer values than this say too little about what is usual. */
const MIN_PEERS = 8;
/** The modified z-score above which a value is an outlier. */
const MAX_SCORE = 3.5;
/** An outlier is also apart from the usual values: by this ratio, or by this much of the median. */
export const MIN_RATIO = 1.5;
/** Larger groups apart from the rest, as of a dearer line of products, are no mistake. */
const MAX_GROUP = 2;
const MAX_GROUP_SHARE = 0.1;
/** With fewer siblings holding a value, there is no saying which one is wrong. */
const MIN_SIBLINGS = 3;
/** Longer texts are prose, which may well differ only in how it is spaced. */
const MAX_SPELLED_LENGTH = 100;

export type DetectorRecord = {
  id: string;
  entity_type_id: string;
  family_id: string;
  parent_id: string | null;
};

export type DetectorAttribute = { id: string; type: string; config: Record<string, unknown> };

/** A value a record sets itself. */
export type Observation = {
  entity_id: string;
  attribute_id: string;
  locale: string;
  catalog: string;
  channel: string;
  value: unknown;
};

export type Finding = {
  observation: Observation;
  kind: AnomalyKind;
  /** The currency of the price that is suspicious; '' for other values */
  currency: string;
  detail: AnomalyDetail;
};

export type DetectorInput = {
  records: ReadonlyMap<string, DetectorRecord>;
  attributes: ReadonlyMap<string, DetectorAttribute>;
  /** The variant axes of each family, which tell siblings apart */
  axes: ReadonlyMap<string, ReadonlySet<string>>;
  observations: readonly Observation[];
};

type Measurement = { amount: number; unit: string };
type Price = { amount: string; currency: string };

/** One number to compare with those of the same kind of record. */
type Sample = { observation: Observation; currency: string; x: number };

const median = (values: readonly number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

const rounded = (value: number) => Number(value.toPrecision(4));

const groupBy = <T>(items: readonly T[], keyOf: (item: T) => string) => [
  ...Map.groupBy(items, keyOf).values()
];

const key = (...parts: (string | null)[]) => parts.join('\u0000');

const familyOf = (attribute: DetectorAttribute): MeasurementFamily | null => {
  const family = attribute.config['family'];
  return typeof family === 'string' && isMeasurementFamily(family) ? family : null;
};

const samplesOf = (attribute: DetectorAttribute, observation: Observation): Sample[] => {
  const sample = (x: number, currency = '') =>
    Number.isFinite(x) ? [{ observation, currency, x }] : [];
  const { value } = observation;
  switch (attribute.type) {
    case 'number':
      return typeof value === 'number' ? sample(value) : [];
    case 'measurement': {
      const family = familyOf(attribute);
      const { amount, unit } = value as Measurement;
      if (family === null || !unitsInFamily(family).includes(unit)) return [];
      // Ratios of temperatures say nothing, so they are compared in the more familiar degrees
      return sample(
        family === 'temperature'
          ? convertMeasurement(family, amount, unit, 'C')
          : normalizeMeasurement(family, amount, unit)
      );
    }
    case 'price':
      return (value as Price[]).flatMap(price => sample(Number(price.amount), price.currency));
    default:
      return [];
  }
};

/** A hint when the value would be usual in another unit, or with the decimal point moved. */
const unitHint = (
  attribute: DetectorAttribute,
  sample: Sample,
  usual: number
): AnomalyDetail['unit_hint'] => {
  if (usual <= 0 || sample.x <= 0) return undefined;
  const distance = (x: number) => Math.abs(Math.log(x / usual));
  const near = (x: number) => x > 0 && distance(x) <= Math.log(MIN_RATIO);

  if (attribute.type === 'measurement') {
    const family = familyOf(attribute)!;
    if (family === 'temperature') return undefined;
    const { amount, unit } = sample.observation.value as Measurement;
    const [closest] = unitsInFamily(family)
      .filter(other => other !== unit)
      .map(other => ({ unit: other, x: normalizeMeasurement(family, amount, other) }))
      .filter(candidate => near(candidate.x))
      .toSorted((a, b) => distance(a.x) - distance(b.x));
    if (closest) return { unit: closest.unit };
  }
  const factor = [10, 100, 1000, 0.1, 0.01, 0.001].find(candidate => near(sample.x / candidate));
  return factor === undefined ? undefined : { factor };
};

/** The median as a value of the attribute, in the unit or currency of the suspicious one. */
const expectedValue = (attribute: DetectorAttribute, sample: Sample, usual: number) => {
  if (attribute.type === 'price') {
    return { amount: String(Number(usual.toFixed(2))), currency: sample.currency };
  }
  if (attribute.type !== 'measurement') return rounded(usual);
  const family = familyOf(attribute)!;
  const { unit } = sample.observation.value as Measurement;
  const from = family === 'temperature' ? 'C' : null;
  const amount =
    from === null
      ? usual / normalizeMeasurement(family, 1, unit)
      : convertMeasurement(family, usual, from, unit);
  return { amount: rounded(amount), unit };
};

/**
 * The numbers in small groups set apart from the usual ones. Without this, the end of an even spread
 * or a second price level would be flagged for being far from the middle.
 */
const setApart = (
  values: readonly number[],
  usual: number,
  apart: (lower: number, higher: number) => boolean
) => {
  const sorted = values.toSorted((a, b) => a - b);
  const groups: number[][] = [];
  for (const value of sorted) {
    const group = groups.at(-1);
    if (group && !apart(group.at(-1)!, value)) group.push(value);
    else groups.push([value]);
  }
  const limit = Math.max(MAX_GROUP, Math.floor(values.length * MAX_GROUP_SHARE));
  return new Set(
    groups
      .filter(group => group.length <= limit && (usual < group[0]! || usual > group.at(-1)!))
      .flat()
  );
};

const outliersOf = (attribute: DetectorAttribute, samples: readonly Sample[]): Finding[] => {
  if (samples.length < MIN_PEERS) return [];
  // Sizes and prices are skewed: what matters is how many times larger one is than another
  const interval = familyOf(attribute) === 'temperature';
  const logarithmic = !interval && samples.every(sample => sample.x > 0);
  const scale = (x: number) => (logarithmic ? Math.log(x) : x);
  const scaled = samples.map(sample => scale(sample.x));
  const centre = median(scaled);
  const deviations = scaled.map(value => Math.abs(value - centre));
  const mad = median(deviations);
  // Half or more being the same leaves no median deviation, so the mean is used instead
  const spread =
    mad > 0
      ? mad / 0.6745
      : (deviations.reduce((sum, value) => sum + value, 0) / deviations.length) * 1.253314;
  if (spread <= 1e-12) return [];
  const values = samples.map(sample => sample.x);
  const usual = median(values);
  // Degrees have no ratios, so for them the score alone decides
  const apart = interval
    ? null
    : setApart(values, usual, (lower, higher) =>
        logarithmic
          ? higher / lower > MIN_RATIO
          : higher - lower > (MIN_RATIO - 1) * Math.abs(usual)
      );

  return samples.flatMap((sample): Finding[] => {
    if (Math.abs(scale(sample.x) - centre) / spread <= MAX_SCORE) return [];
    if (apart && !apart.has(sample.x)) return [];
    const hint = interval ? undefined : unitHint(attribute, sample, usual);
    return [
      {
        observation: sample.observation,
        kind: 'outlier',
        currency: sample.currency,
        detail: {
          expected: expectedValue(attribute, sample, usual),
          peers: samples.length - 1,
          ...(hint ? { unit_hint: hint } : {})
        }
      }
    ];
  });
};

/** Values of a kind of record that are far from the others. */
export const findOutliers = ({ records, attributes, observations }: DetectorInput): Finding[] => {
  const samples = observations.flatMap(observation => {
    const attribute = attributes.get(observation.attribute_id);
    return attribute ? samplesOf(attribute, observation) : [];
  });
  return groupBy(samples, ({ observation, currency }) => {
    const record = records.get(observation.entity_id)!;
    return key(
      observation.attribute_id,
      record.entity_type_id,
      record.family_id,
      observation.locale,
      observation.catalog,
      observation.channel,
      currency
    );
  }).flatMap(group => outliersOf(attributes.get(group[0]!.observation.attribute_id)!, group));
};

const spellingKey = (text: string) =>
  text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');

/** Short texts written in more than one way, where one way is the common one. */
export const findSpellingVariants = ({
  records,
  attributes,
  observations
}: DetectorInput): Finding[] => {
  const texts = observations.filter(
    ({ attribute_id, value }) =>
      attributes.get(attribute_id)?.type === 'text' &&
      typeof value === 'string' &&
      value.length <= MAX_SPELLED_LENGTH &&
      !value.includes('\n') &&
      spellingKey(value) !== ''
  );
  return groupBy(texts, ({ entity_id, attribute_id, locale, catalog, channel, value }) =>
    key(
      attribute_id,
      records.get(entity_id)!.entity_type_id,
      locale,
      catalog,
      channel,
      spellingKey(value as string)
    )
  ).flatMap(group => {
    const spellings = groupBy(group, ({ value }) => value as string)
      // The most used first; a tie goes to the one that sorts first, so scans agree
      .toSorted(
        (a, b) =>
          b.length - a.length || ((a[0]!.value as string) < (b[0]!.value as string) ? -1 : 1)
      );
    const [common, ...others] = spellings;
    return others.flat().map(
      (observation): Finding => ({
        observation,
        kind: 'spelling_variant',
        currency: '',
        detail: { expected: common![0]!.value, peers: common!.length }
      })
    );
  });
};

const siblingTypes = new Set(['select', 'boolean', 'text', 'number', 'measurement']);

/** What two values must share to be the same, so that 1 m and 100 cm are. */
const sameness = (attribute: DetectorAttribute, value: unknown) => {
  if (attribute.type === 'measurement') {
    const family = familyOf(attribute);
    const { amount, unit } = value as Measurement;
    if (family !== null && unitsInFamily(family).includes(unit)) {
      return String(normalizeMeasurement(family, amount, unit));
    }
  }
  return JSON.stringify(value);
};

/** A variant that differs from all its siblings, which agree with each other. */
export const findSiblingMismatches = ({
  records,
  attributes,
  axes,
  observations
}: DetectorInput): Finding[] => {
  const compared = observations.filter(({ entity_id, attribute_id }) => {
    const record = records.get(entity_id)!;
    const attribute = attributes.get(attribute_id);
    return (
      record.parent_id !== null &&
      attribute !== undefined &&
      siblingTypes.has(attribute.type) &&
      !axes.get(record.family_id)?.has(attribute_id)
    );
  });
  return groupBy(compared, ({ entity_id, attribute_id, locale, catalog, channel }) =>
    key(records.get(entity_id)!.parent_id, attribute_id, locale, catalog, channel)
  ).flatMap((group): Finding[] => {
    if (group.length < MIN_SIBLINGS) return [];
    const attribute = attributes.get(group[0]!.attribute_id)!;
    const values = groupBy(group, ({ value }) => sameness(attribute, value)).toSorted(
      (a, b) => b.length - a.length
    );
    const [common, odd] = values;
    if (values.length !== 2 || odd!.length !== 1) return [];
    return [
      {
        observation: odd![0]!,
        kind: 'sibling_mismatch',
        currency: '',
        detail: { expected: common![0]!.value, peers: common!.length }
      }
    ];
  });
};

/** Every suspicious value; a sibling mismatch is left out when another finding says why. */
export const findAnomalies = (input: DetectorInput): Finding[] => {
  const findings = [...findOutliers(input), ...findSpellingVariants(input)];
  const addressOf = ({ observation }: Finding) =>
    key(observation.entity_id, observation.attribute_id, scopeKey(observation));
  const found = new Set(findings.map(addressOf));
  return [
    ...findings,
    ...findSiblingMismatches(input).filter(finding => !found.has(addressOf(finding)))
  ];
};

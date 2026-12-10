import { convertMeasurement, type MeasurementFamily } from './measurementUnits';

/**
 * Pure value rules shared by every write path (UI, API, import). Each check returns an error
 * message fit for users, or `null` when the value is valid.
 */
export type ValidationIssue = {
  attribute_id: string;
  locale: string | null;
  channel: string | null;
  code: string;
  message: string;
};

export const isValidPattern = (pattern: string): boolean => {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
};

export const validateTextPattern = (
  value: string,
  pattern: string | undefined,
  message?: string
): string | null => {
  if (pattern === undefined || pattern === '') return null;
  if (!isValidPattern(pattern)) return null;
  return new RegExp(pattern).test(value) ? null : (message ?? `Must match ${pattern}`);
};

export const validateRange = (value: number, min?: number, max?: number): string | null => {
  if (min !== undefined && max !== undefined && (value < min || value > max)) {
    return `Must be between ${min} and ${max}`;
  }
  if (min !== undefined && value < min) return `Must be at least ${min}`;
  if (max !== undefined && value > max) return `Must be at most ${max}`;
  return null;
};

type MeasurementRules = {
  family: MeasurementFamily;
  default_unit: string;
  min?: number | undefined;
  max?: number | undefined;
  decimals?: number | undefined;
};

const decimalPlaces = (value: number) => {
  const [, fraction = ''] = value.toFixed(10).replace(/0+$/, '').split('.');
  return fraction.length;
};

/**
 * Range limits are expressed in the attribute's default unit, so the entered amount is converted
 * to it before comparing. Decimals apply to the amount as typed.
 */
export const validateMeasurement = (
  rules: MeasurementRules,
  amount: number,
  unit: string
): string | null => {
  if (rules.decimals !== undefined && decimalPlaces(amount) > rules.decimals) {
    return rules.decimals === 0
      ? 'Expected a whole number'
      : `At most ${rules.decimals} decimal places`;
  }
  if (rules.min === undefined && rules.max === undefined) return null;
  const converted = convertMeasurement(rules.family, amount, unit, rules.default_unit);
  const error = validateRange(converted, rules.min, rules.max);
  return error === null ? null : `${error} ${rules.default_unit}`;
};

export const textFormats = ['gtin', 'url', 'email', 'country_code'] as const;
export type TextFormat = (typeof textFormats)[number];

export const textFormatLabels: Record<TextFormat, string> = {
  gtin: 'GTIN / EAN / UPC',
  url: 'Web address (URL)',
  email: 'Email address',
  country_code: 'Country code (ISO 3166-1 alpha-2)'
};

const COUNTRY_CODES = new Set(
  (
    'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
    'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
    'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
    'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT ' +
    'MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
    'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG ' +
    'UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
  ).split(' ')
);

/** GTIN-8, -12, -13 and -14 share one check digit scheme. */
export const isValidGtin = (value: string): boolean => {
  if (!/^\d+$/.test(value) || ![8, 12, 13, 14].includes(value.length)) return false;
  const digits = [...value].map(Number);
  const check = digits.pop() as number;
  const sum = digits
    .reverse()
    .reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
};

export const validateTextFormat = (
  value: string,
  format: TextFormat | undefined
): string | null => {
  switch (format) {
    case undefined:
      return null;
    case 'gtin':
      return isValidGtin(value) ? null : 'Not a valid GTIN (check the digits and the check digit)';
    case 'url':
      try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:'
          ? null
          : 'Must be a web address starting with http:// or https://';
      } catch {
        return 'Must be a web address starting with http:// or https://';
      }
    case 'email':
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? null : 'Not a valid email address';
    case 'country_code':
      return COUNTRY_CODES.has(value) ? null : 'Use a two-letter ISO country code, such as SE';
  }
};

/** Characters a reader sees: tags are dropped and the common entities count as one. */
export const visibleLength = (markup: string): number =>
  markup
    .replace(/<[^>]*>/g, '')
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, ' ')
    .trim().length;

export const validateLength = (length: number, min?: number, max?: number): string | null => {
  if (min !== undefined && length < min) return `Must be at least ${min} characters`;
  if (max !== undefined && length > max) return `Must be at most ${max} characters`;
  return null;
};

export const validateItemCount = (count: number, min?: number, max?: number): string | null => {
  if (min !== undefined && count < min) return `Choose at least ${min}`;
  if (max !== undefined && count > max) return `Choose at most ${max}`;
  return null;
};

type DateRules = {
  min?: string | undefined;
  max?: string | undefined;
  not_in_past?: boolean | undefined;
};

/** Dates are YYYY-MM-DD strings, which order correctly as text. `today` is passed in. */
export const validateDate = (value: string, rules: DateRules, today: string): string | null => {
  if (rules.not_in_past === true && value < today) return 'Must not be in the past';
  if (rules.min !== undefined && value < rules.min) return `Must be on or after ${rules.min}`;
  if (rules.max !== undefined && value > rules.max) return `Must be on or before ${rules.max}`;
  return null;
};

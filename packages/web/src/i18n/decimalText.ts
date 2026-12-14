import { format } from './i18n';

/** A stored decimal, which has a point, as the user types it. */
export const toDecimalText = (canonical: string) =>
  canonical.replace('.', format().decimalSeparator);

/** What the user typed, with the decimal point that parsing needs. */
export const fromDecimalText = (typed: string) =>
  format().decimalSeparator === ',' ? typed.replace(',', '.') : typed;

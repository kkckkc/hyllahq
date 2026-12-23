import { attributeConfigSchemas } from '../attributesContract';
import { CSV_LIST_SEPARATOR } from '../transfersContract';
import { validateRange } from '../validation';
import { CellError, defineAttributeType, fail } from './definition';
import { DECIMAL_PATTERN, isRecord, listFromCell } from './values';

type Price = { amount: string; currency: string };

/** The number of decimals an amount in the currency can have. */
export const currencyDigits = (currency: string) => {
  try {
    return (
      new Intl.NumberFormat('en', {
        style: 'currency',
        currency
      }).resolvedOptions().maximumFractionDigits ?? 2
    );
  } catch {
    return fail(`'${currency}' is not a currency`);
  }
};

export const priceType = defineAttributeType({
  code: 'price',
  label: 'Price',
  hint: 'Amount and currency',
  configSchema: attributeConfigSchemas.price,
  validate: (raw, config, { rule }): Price[] => {
    if (!Array.isArray(raw)) return fail('Expected a list of prices');
    const seen = new Set<string>();
    return raw.map(item => {
      if (!isRecord(item)) return fail('Expected an amount and a currency');
      const { amount, currency } = item;
      if (typeof amount !== 'string' || !DECIMAL_PATTERN.test(amount)) {
        return fail('The amount must be a decimal string such as "19.90"');
      }
      if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
        return fail('The currency must be a three-letter upper case code');
      }
      const { currencies } = config;
      if (currencies && !currencies.includes(currency)) fail(`${currency} is not accepted`);
      if (seen.has(currency)) fail(`There is more than one price in ${currency}`);
      seen.add(currency);
      if ((amount.split('.')[1]?.length ?? 0) > currencyDigits(currency)) {
        fail(`Too many decimals for ${currency}`);
      }
      rule(validateRange(Number(amount), config.min, config.max));
      return { amount, currency };
    });
  },
  normalise: value => value,
  toCell: value =>
    (value as Price[])
      .map(({ amount, currency }) => `${amount} ${currency}`)
      .join(CSV_LIST_SEPARATOR),
  fromCell: cell =>
    listFromCell(cell).map(item => {
      const match = /^(\S+)\s+([A-Za-z]{3})$/.exec(item);
      if (!match) throw new CellError(`'${item}' is not an amount and a currency, e.g. 19.90 EUR`);
      return {
        amount: (match[1] as string).replace(',', '.'),
        currency: match[2]
      };
    }),
  display: () => null,
  // A channel is sent the prices in its currencies, or all of them when it lists none
  forChannel: (value, { currency_codes }) =>
    currency_codes.length === 0 || !Array.isArray(value)
      ? value
      : value.filter(
          price => !isRecord(price) || currency_codes.includes(String(price['currency'] ?? ''))
        )
});

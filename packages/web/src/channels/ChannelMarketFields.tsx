import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import type { Channel, SettingSource } from '@hyllahq/api-types/channelsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { useState } from 'react';
import { t } from '../i18n/i18n';
import { LocaleChecks } from '../locales/LocaleChecks';
import { parseCurrencies } from './channelDraft';
import { SettingSourceField } from './SettingSourceField';

/** The languages and currencies of a channel while they are edited. */
export type ChannelMarketDraft = {
  localesFrom: SettingSource;
  locales: string[];
  currenciesFrom: SettingSource;
  currencies: string;
};

/** A new channel follows its catalog until it is given its own. */
export const useChannelMarketDraft = (channel: Channel | null) =>
  useState<ChannelMarketDraft>(() => ({
    localesFrom: channel?.locales_from ?? 'catalog',
    locales: channel?.locale_codes ?? [],
    currenciesFrom: channel?.currencies_from ?? 'catalog',
    currencies: (channel?.currency_codes ?? []).join(', ')
  }));

/** What to save, and what is wrong with it. Without a catalog there is nothing to follow. */
export const channelMarketOf = (draft: ChannelMarketDraft, catalog: Catalog | undefined) => {
  const followsCurrencies = catalog !== undefined && draft.currenciesFrom === 'catalog';
  const currencies = parseCurrencies(followsCurrencies ? '' : draft.currencies);
  return {
    problem: currencies.problem,
    settings: {
      locale_codes: catalog !== undefined && draft.localesFrom === 'catalog' ? null : draft.locales,
      currency_codes: followsCurrencies ? null : currencies.codes
    }
  };
};

export const ChannelMarketFields = ({
  draft,
  catalog,
  locales,
  onChange
}: {
  draft: ChannelMarketDraft;
  catalog: Catalog | undefined;
  locales: Locale[];
  onChange: (draft: ChannelMarketDraft) => void;
}) => {
  const labelOf = (code: string) => locales.find(locale => locale.code === code)?.label ?? code;
  return (
    <>
      <Fieldset>
        <FieldsetLegend>{t('common.locales')}</FieldsetLegend>
        {catalog && (
          <SettingSourceField
            label={t('common.locales')}
            value={draft.localesFrom}
            ofCatalog={
              catalog.locale_codes.length === 0
                ? t('catalogs.notSet')
                : catalog.locale_codes.map(labelOf).join(', ')
            }
            onChange={localesFrom =>
              onChange({
                ...draft,
                localesFrom,
                locales: draft.locales.length === 0 ? catalog.locale_codes : draft.locales
              })
            }
          />
        )}
        {!(catalog && draft.localesFrom === 'catalog') && (
          <LocaleChecks
            locales={locales}
            selected={draft.locales}
            onChange={codes => onChange({ ...draft, locales: codes, localesFrom: 'channel' })}
          />
        )}
      </Fieldset>
      {catalog && (
        <Fieldset>
          <FieldsetLegend>{t('channels.currencies')}</FieldsetLegend>
          <SettingSourceField
            label={t('channels.currencies')}
            value={draft.currenciesFrom}
            ofCatalog={
              catalog.currency_codes.length === 0
                ? t('channels.any')
                : catalog.currency_codes.join(', ')
            }
            onChange={currenciesFrom =>
              onChange({
                ...draft,
                currenciesFrom,
                currencies:
                  draft.currencies.trim() === ''
                    ? catalog.currency_codes.join(', ')
                    : draft.currencies
              })
            }
          />
        </Fieldset>
      )}
      {!(catalog && draft.currenciesFrom === 'catalog') && (
        <Field>
          <FieldLabel>{t('channels.currenciesThreeLetterCodesBlank')}</FieldLabel>
          <Input
            value={draft.currencies}
            placeholder={t('channels.sekEur')}
            onChange={event =>
              onChange({ ...draft, currencies: event.target.value, currenciesFrom: 'channel' })
            }
          />
        </Field>
      )}
    </>
  );
};

import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { SIZE_SYSTEMS, type SizeSystem } from '@hyllahq/api-types/markets';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogForm
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../categories/CategoryDialog.module.css';
import { CategoryDialogHeader, DialogField, FormError } from '../categories/CategoryDialogParts';
import { parseCurrencies } from '../channels/channelDraft';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { LocaleChecks } from '../locales/LocaleChecks';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { countryOptions } from './countryName';
import { type ChannelChange, marketChanges } from './marketChanges';

/** Changes which market a catalog is for, and says what that does to its channels. */
export const CatalogMarketDialog = ({
  catalog,
  channels,
  locales,
  onClose
}: {
  catalog: Catalog;
  channels: readonly Channel[];
  locales: readonly Locale[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [country, setCountry] = useState(catalog.country ?? '');
  const [sizeSystem, setSizeSystem] = useState<SizeSystem | ''>(catalog.size_system ?? '');
  const [selected, setSelected] = useState(catalog.locale_codes);
  const [currencyText, setCurrencyText] = useState(catalog.currency_codes.join(', '));
  const [countries] = useState(countryOptions);
  const currencies = parseCurrencies(currencyText);
  const changes = marketChanges(channels, catalog.code, {
    locale_codes: selected,
    // Half a code is not a change yet
    currency_codes: currencies.problem === null ? currencies.codes : catalog.currency_codes
  });

  const same = (codes: readonly string[], others: readonly string[]) =>
    codes.length === others.length && codes.every(code => others.includes(code));
  const unchanged =
    country === (catalog.country ?? '') &&
    sizeSystem === (catalog.size_system ?? '') &&
    same(selected, catalog.locale_codes) &&
    same(currencies.codes, catalog.currency_codes);

  const save = useMutation({
    mutationFn: () =>
      api.catalogs.update({
        workspace,
        catalog: catalog.code,
        country: country === '' ? null : country,
        size_system: sizeSystem === '' ? null : sizeSystem,
        locale_codes: selected,
        currency_codes: currencies.codes
      }),
    onSuccess: async () => {
      // The languages of the channels that follow it decide what their records are scored on
      await Promise.all(
        [
          ['catalogs'],
          ['channels'],
          ['home'],
          ['entities'],
          ['completeness'],
          ['history', workspace]
        ].map(queryKey => queryClient.invalidateQueries({ queryKey }))
      );
      onClose();
    }
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <CategoryDialogHeader
          title={t('catalogs.editMarket')}
          description={t('catalogs.editMarketText', { catalog: catalog.label })}
        />
        <DialogForm onSubmit={submit}>
          <DialogBody className={dialogStyles.body}>
            <DialogField label={t('catalogs.country')}>
              {id => (
                <select
                  id={id}
                  // biome-ignore lint/a11y/noAutofocus: otherwise the close button of the dialog has the focus
                  autoFocus
                  className={dialogStyles.select}
                  value={country}
                  onChange={event => setCountry(event.target.value)}
                >
                  <option value="">{t('catalogs.notSet')}</option>
                  {countries.map(({ code, name }) => (
                    <option key={code} value={code}>
                      {name}
                    </option>
                  ))}
                </select>
              )}
            </DialogField>
            <Fieldset>
              <FieldsetLegend>{t('common.languages')}</FieldsetLegend>
              <LocaleChecks locales={locales} selected={selected} onChange={setSelected} />
            </Fieldset>
            <DialogField label={t('channels.currenciesThreeLetterCodesBlank')}>
              {id => (
                <Input
                  id={id}
                  value={currencyText}
                  placeholder={t('channels.sekEur')}
                  onChange={event => setCurrencyText(event.target.value)}
                />
              )}
            </DialogField>
            <DialogField label={t('catalogs.sizeSystem')}>
              {id => (
                <select
                  id={id}
                  className={dialogStyles.select}
                  value={sizeSystem}
                  onChange={event => setSizeSystem(event.target.value as SizeSystem | '')}
                >
                  <option value="">{t('catalogs.notSet')}</option>
                  {SIZE_SYSTEMS.map(system => (
                    <option key={system} value={system}>
                      {system}
                    </option>
                  ))}
                </select>
              )}
            </DialogField>
            <p className={dialogStyles.muted}>{t('catalogs.sizeSystemHint')}</p>
            <section
              aria-label={t('catalogs.affectedChannels')}
              aria-live="polite"
              className={dialogStyles.hint}
            >
              {changes.affected.length === 0 ? (
                t(unchanged ? 'catalogs.nothingChanged' : 'catalogs.noChannelsAffected')
              ) : (
                <>
                  <strong>{t('catalogs.affectedChannels')}</strong>
                  <ul>
                    {changes.affected.map(change => (
                      <li key={change.code}>
                        <ChangeText change={change} locales={locales} />
                      </li>
                    ))}
                  </ul>
                  {changes.unaffected > 0 &&
                    t('catalogs.unaffectedChannels', { count: changes.unaffected })}
                </>
              )}
            </section>
            {currencies.problem !== null && (
              <p className={dialogStyles.error} role="alert">
                {currencies.problem}
              </p>
            )}
            <FormError error={save.error} />
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={save.isPending || unchanged || currencies.problem !== null}
            >
              {t('catalogs.saveMarket')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

/** What one channel gains and loses, such as `Web: adds German, removes English`. */
const ChangeText = ({ change, locales }: { change: ChannelChange; locales: readonly Locale[] }) => {
  const languages = (codes: readonly string[]) =>
    codes.map(code => locales.find(locale => locale.code === code)?.label ?? code).join(', ');
  const currencies = (codes: readonly string[]) =>
    codes.length === 0 ? t('catalogs.anyCurrency') : codes.join(', ');
  const { label, addedLocales, removedLocales } = change;
  const parts = [
    ...(addedLocales.length > 0
      ? [t('catalogs.addsLanguages', { languages: languages(addedLocales) })]
      : []),
    ...(removedLocales.length > 0
      ? [t('catalogs.removesLanguages', { languages: languages(removedLocales) })]
      : []),
    ...(change.currencies
      ? [
          t('catalogs.changesCurrencies', {
            before: currencies(change.currencies.before),
            after: currencies(change.currencies.after)
          })
        ]
      : [])
  ];
  return (
    <>
      {label}
      {': '}
      {parts.join('; ')}
    </>
  );
};

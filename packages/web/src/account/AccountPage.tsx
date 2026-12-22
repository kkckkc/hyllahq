import { createFormatter } from '@hyllahq/api-types/formatting';
import {
  FORMAT_LOCALES,
  type Preferences,
  UI_LANGUAGES,
  type UiLanguage
} from '@hyllahq/api-types/preferences';
import { Button } from '@hyllahq/components/Button';
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem
} from '@hyllahq/components/Combobox';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Form, FormActions } from '@hyllahq/components/Form';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { currentUserQuery } from '../auth/session';
import { NotificationSettings } from '../notifications/NotificationSettings';
import { effectivePreferences } from '../i18n/browserPreferences';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import styles from './AccountPage.module.css';

/** Each language is named in itself, so that it can be found whatever the interface is in. */
const LANGUAGE_NAMES: Record<UiLanguage, string> = { en: 'English', sv: 'Svenska' };

// Some browsers leave UTC out, which is what a user who never chose a time zone has
const timeZones = [...new Set(['UTC', ...Intl.supportedValuesOf('timeZone')])];

const sample = (preferences: Preferences) => {
  const format = createFormatter(preferences);
  return `${format.number(12480.5)} · ${format.date('2026-12-10')}`;
};

/** The signed in user's own choices: what only they see. */
export const AccountPage = () => {
  const queryClient = useQueryClient();
  const { data: user } = useQuery(currentUserQuery);
  const stored = effectivePreferences(user);
  const [preferences, setPreferences] = useState(stored);
  const change = (changes: Partial<Preferences>) =>
    setPreferences(current => ({ ...current, ...changes }));

  const save = useMutation({
    mutationFn: () => api.session.updatePreferences(preferences),
    onSuccess: async updated => {
      queryClient.setQueryData(currentUserQuery.queryKey, updated);
      // Notifications and job names are worded by the server
      await queryClient.invalidateQueries();
    }
  });

  if (!user) return null;

  const formats = FORMAT_LOCALES.map(format_locale => ({
    value: format_locale,
    label: sample({ ...preferences, format_locale })
  }));
  const languages = UI_LANGUAGES.map(value => ({ value, label: LANGUAGE_NAMES[value] }));
  const unchanged =
    preferences.ui_language === stored.ui_language &&
    preferences.time_zone === stored.time_zone &&
    preferences.format_locale === stored.format_locale;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('account.eyebrow')}
        title={t('account.title')}
        subtitle={t('account.subtitle')}
      />
      <Form className={styles.form} onSubmit={submit}>
        <Field>
          <FieldLabel>{t('common.name')}</FieldLabel>
          <Input readOnly value={user.display_name} />
        </Field>
        <Field>
          <FieldLabel>{t('common.email')}</FieldLabel>
          <Input readOnly value={user.email ?? ''} />
        </Field>
        <Field>
          <FieldLabel>{t('account.language')}</FieldLabel>
          <Select
            items={languages}
            value={preferences.ui_language}
            onValueChange={value => change({ ui_language: value as UiLanguage })}
          >
            <SelectTrigger aria-label={t('account.language')} />
            <SelectContent>
              {languages.map(language => (
                <SelectItem key={language.value} value={language.value}>
                  {language.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>{t('account.languageHint')}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel>{t('account.timeZone')}</FieldLabel>
          <Combobox
            items={timeZones}
            value={preferences.time_zone}
            onValueChange={(value: string | null) => {
              if (value !== null) change({ time_zone: value });
            }}
          >
            <ComboboxInput aria-label={t('account.timeZone')} />
            <ComboboxContent emptyMessage={t('account.noSuchTimeZone')}>
              {(zone: string) => (
                <ComboboxItem key={zone} value={zone}>
                  {zone}
                </ComboboxItem>
              )}
            </ComboboxContent>
          </Combobox>
        </Field>
        <Field>
          <FieldLabel>{t('account.formats')}</FieldLabel>
          <Select
            items={formats}
            value={preferences.format_locale}
            onValueChange={value =>
              change({ format_locale: value as Preferences['format_locale'] })
            }
          >
            <SelectTrigger aria-label={t('account.formats')} />
            <SelectContent>
              {formats.map(format => (
                <SelectItem key={format.value} value={format.value}>
                  {format.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {save.error && (
          <p className={styles.error} role="alert">
            {errorMessage(save.error)}
          </p>
        )}
        <FormActions>
          <Button type="submit" disabled={unchanged || save.isPending}>
            {save.isPending ? t('common.saving') : t('common.save')}
          </Button>
        </FormActions>
      </Form>
      <section className={styles.notifications} aria-labelledby="notification-settings">
        <h2 id="notification-settings" className={styles.heading}>
          {t('notifications.notifyMeAbout')}
        </h2>
        <p className={styles.hint}>{t('account.notificationsHint')}</p>
        <NotificationSettings />
      </section>
    </div>
  );
};

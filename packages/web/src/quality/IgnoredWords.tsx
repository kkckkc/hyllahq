import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './QualityPage.module.css';
import { ignoredWordsQuery } from './qualityQueries';

const ALL_LOCALES = 'all';

/** The words, such as brand names, that are never reported as misspelled. */
export const IgnoredWords = ({ canEdit }: { canEdit: boolean }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const words = useQuery(ignoredWordsQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const [word, setWord] = useState('');
  const [locale, setLocale] = useState(ALL_LOCALES);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['quality', workspace] });
  const add = useMutation({
    mutationFn: () =>
      api.quality.addIgnoredWord({
        workspace,
        word,
        locale: locale === ALL_LOCALES ? '' : locale
      }),
    onSuccess: async () => {
      setWord('');
      await refresh();
    }
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.quality.removeIgnoredWord({ workspace, id }),
    onSuccess: refresh
  });

  const localeItems = [
    { value: ALL_LOCALES, label: t('quality.everyLanguage') },
    ...(locales.data ?? []).map(candidate => ({ value: candidate.code, label: candidate.label }))
  ];
  const localeLabel = (code: string) =>
    localeItems.find(item => item.value === (code === '' ? ALL_LOCALES : code))?.label ?? code;
  const failure = words.error ?? add.error ?? remove.error;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    add.mutate();
  };

  return (
    <section className={styles.section} aria-labelledby="ignored-words">
      <h2 id="ignored-words" className={styles.heading}>
        {t('quality.dictionary')}
      </h2>
      <p className={styles.muted}>{t('quality.wordsSuchAsBrandNames')}</p>
      {canEdit && (
        <form className={styles.filters} onSubmit={submit}>
          <Input
            size="sm"
            className={styles.word}
            required
            maxLength={100}
            aria-label={t('quality.word')}
            placeholder={t('quality.word')}
            value={word}
            onChange={event => setWord(event.target.value)}
          />
          <Select items={localeItems} value={locale} onValueChange={v => setLocale(String(v))}>
            <SelectTrigger aria-label={t('quality.language')} size="sm" />
            <SelectContent>
              {localeItems.map(item => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="submit" size="sm" disabled={add.isPending}>
            {t('quality.addWord')}
          </Button>
        </form>
      )}
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {(words.data?.length ?? 0) > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('quality.word')}</TableHead>
              <TableHead>{t('quality.language')}</TableHead>
              {canEdit && <TableHead align="end">{t('common.actions')}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {words.data?.map(entry => (
              <TableRow key={entry.id}>
                <TableCell>{entry.word}</TableCell>
                <TableCell>{localeLabel(entry.locale)}</TableCell>
                {canEdit && (
                  <TableCell align="end">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      tone="neutral"
                      aria-label={t('quality.remove3', { word: entry.word })}
                      disabled={remove.isPending}
                      onClick={() => remove.mutate(entry.id)}
                    >
                      {t('common.remove')}
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
};

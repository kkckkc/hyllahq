import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { formatUntypedValue } from '../attributeTypes/formatStoredValue';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { limitOf } from '../lib/templateLimitDraft';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  cleanMappings,
  cleanTemplates,
  type FieldKind,
  type MappingDraft,
  mappingProblem,
  type TemplateDraft
} from './channelDraft';
import styles from './ChannelsPage.module.css';

const PREVIEW_DELAY_MS = 300;

/** Any name does, as the field may not have one yet. */
const NAME = 'preview';

type Asked = Pick<
  Parameters<typeof api.channels.previewField>[0],
  'locale' | 'replaces' | 'mapping' | 'template'
>;

/** What the field would hold for a few records, as it is filled in now. */
export const ChannelFieldPreview = ({
  channel,
  locales,
  replaces,
  kind,
  mapping,
  template,
  attributes
}: {
  channel: Channel;
  locales: readonly Locale[];
  /** The name of the saved field that is changed; null for a new one */
  replaces: string | null;
  kind: FieldKind;
  mapping: MappingDraft;
  template: TemplateDraft;
  attributes: readonly Attribute[];
}) => {
  const workspace = useWorkspaceId();
  const id = useId();
  const locale = channel.locale_codes[0];
  const known = new Set(locales.map(({ code }) => code));
  const mappings = kind === 'mapping' ? [{ ...mapping, target_field: NAME }] : [];
  const templates = kind === 'template' ? [{ ...template, target_field: NAME }] : [];
  const [one] = cleanMappings(mappings, attributes, known);
  const [text] = cleanTemplates(templates, known);
  const valid =
    (one !== undefined || text !== undefined) &&
    mappingProblem(mappings, templates, attributes) === null;
  const asked: Asked = {
    ...(locale !== undefined && { locale }),
    replaces,
    ...(one && { mapping: one }),
    ...(text && { template: text })
  };

  // Asked for once typing pauses
  const key = valid ? JSON.stringify(asked) : null;
  const [settled, setSettled] = useState(key);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key), PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [key]);
  const preview = useQuery({
    queryKey: ['channels', workspace, channel.code, 'fieldPreview', settled],
    queryFn: () =>
      api.channels.previewField({
        workspace,
        channel: channel.code,
        ...(JSON.parse(settled!) as Asked)
      }),
    enabled: settled !== null,
    placeholderData: keepPreviousData,
    retry: false
  });
  if (!valid) return null;

  const max = kind === 'template' ? limitOf(template.limit)?.limit?.max : undefined;
  const samples = preview.data ?? [];
  const isLong = (size: number | null) => max !== undefined && size !== null && size > max;
  const long = samples.filter(({ size }) => isLong(size)).length;
  return (
    <section className={styles.links} aria-labelledby={id}>
      <span id={id}>
        {locale === undefined
          ? t('channels.preview')
          : t('channels.previewIn', {
              language: locales.find(({ code }) => code === locale)?.label ?? locale
            })}
      </span>
      {preview.error && <span className={styles.muted}>{errorMessage(preview.error)}</span>}
      {preview.data && samples.length === 0 && (
        <span className={styles.muted}>{t('channels.previewNone')}</span>
      )}
      {samples.length > 0 && (
        <Table size="sm" aria-labelledby={id}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('channels.previewRecord')}</TableHead>
              <TableHead>{t('channels.previewSent')}</TableHead>
              {kind === 'template' && (
                <TableHead align="end">{t('channels.previewLength')}</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {samples.map(({ entity_id, title, value, size }) => (
              <TableRow key={entity_id}>
                <TableCell className={styles.muted}>{title ?? entity_id}</TableCell>
                <TableCell>
                  {value === null || value === undefined ? (
                    <span className={styles.muted}>{t('channels.previewEmpty')}</span>
                  ) : (
                    <span className={styles.sample}>{formatUntypedValue(value)}</span>
                  )}
                </TableCell>
                {kind === 'template' && (
                  <TableCell align="end" className={isLong(size) ? styles.long : styles.muted}>
                    {size !== null &&
                      (max === undefined
                        ? format().number(size)
                        : `${format().number(size)} / ${format().number(max)}`)}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {long > 0 && (
        <span className={styles.code}>
          {t('channels.previewTooLong', { count: long, total: samples.length })}
        </span>
      )}
    </section>
  );
};

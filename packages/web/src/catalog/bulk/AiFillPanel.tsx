import type { ContentSample } from '@hyllahq/api-types/aiContract';
import type { BulkSelectionInput } from '@hyllahq/api-types/bulkActionsContract';
import type { ContentKind } from '@hyllahq/api-types/channelsContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { DialogActions, DialogBody } from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm, DialogSecondary } from '@hyllahq/components/DialogButtons';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import {
  contentCountQuery,
  type ContentFill,
  useFillContent,
  useSampleContent
} from '../../ai/aiQueries';
import { shownValue } from '../../ai/aiFormat';
import { hasContentGeneration } from '../../ai/contentGeneration';
import { attributesQuery, errorMessage } from '../../attributes/attributeQueries';
import { channelsQuery } from '../../channels/channelQueries';
import { format, t } from '../../i18n/i18n';
import { localesQuery } from '../../locales/localeQueries';
import { useWorkspaceId } from '../../workspaces/currentWorkspace';
import styles from './BulkActionDialog.module.css';
import { Choice, isEmpty } from './BulkFields';

/** Has AI write the empty channel content of the selected records, as suggestions to review. */
export const AiFillPanel = ({
  tabs,
  selection,
  initialChannel,
  initialLocale,
  onStarted,
  onClose
}: {
  tabs: ReactNode;
  selection: BulkSelectionInput;
  /** The channel and locale chosen in the header, which are offered first */
  initialChannel?: string | undefined;
  initialLocale?: string | undefined;
  onStarted: (run: { id: string; name: string }) => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const channels = (useQuery(channelsQuery(workspace)).data ?? []).filter(hasContentGeneration);
  const locales = useQuery(localesQuery(workspace)).data ?? [];
  const attributes = useQuery(attributesQuery(workspace)).data ?? [];
  const [channelCode, setChannelCode] = useState(initialChannel);
  const [localeCode, setLocaleCode] = useState(initialLocale);
  const [excluded, setExcluded] = useState<ContentKind[]>([]);
  const [overFallbacks, setOverFallbacks] = useState(true);

  const channel = channels.find(item => item.code === channelCode) ?? channels[0];
  const channelLocales = locales.filter(
    item => item.enabled && channel?.locale_codes.includes(item.code)
  );
  const locale = channelLocales.find(item => item.code === localeCode) ?? channelLocales[0];
  const fill: ContentFill | null =
    channel && locale
      ? {
          selection,
          channel: channel.code,
          locale: locale.code,
          keep_fallbacks: !overFallbacks
        }
      : null;

  const counts = useQuery(contentCountQuery(workspace, fill));
  const fields = counts.data?.items ?? [];
  const chosen = fields.filter(field => field.empty > 0 && !excluded.includes(field.kind));
  const kinds = chosen.map(field => field.kind);
  const total = chosen.reduce((sum, field) => sum + field.empty, 0);
  const totalText = t('catalog.valueCount', { count: total });

  // A sample belongs to the choices it was made for; changing them sets it aside
  const sample = useSampleContent();
  const sampleKey = JSON.stringify([fill, kinds]);
  const shown = sample.data?.of === sampleKey ? sample.data : null;
  const start = useFillContent();
  const ready = fill !== null && total > 0 && !counts.isFetching;
  const error = counts.error ?? sample.error ?? start.error;
  const typeOf = (row: ContentSample) =>
    attributes.find(attribute => attribute.id === row.attribute_id)?.type;
  const labelOf = (row: ContentSample) =>
    [
      attributes.find(attribute => attribute.id === row.attribute_id)?.label ??
        t(`ai.contentKind.${row.kind}`),
      locale?.code,
      channel?.label
    ].join(' · ');

  return (
    <>
      <DialogBody className={styles.body}>
        {tabs}
        <div className={styles.fields}>
          <Choice
            label={t('common.channel')}
            value={channel?.code ?? ''}
            items={channels.map(item => ({ value: item.code, label: item.label }))}
            onChange={code => {
              setChannelCode(code);
              setExcluded([]);
            }}
          />
          <Choice
            label={t('common.locale')}
            value={locale?.code ?? ''}
            items={channelLocales.map(item => ({ value: item.code, label: item.label }))}
            onChange={setLocaleCode}
          />
        </div>
        {channel && !locale && (
          <p className={styles.muted} role="status">
            {t('ai.fillNoLocale')}
          </p>
        )}

        <fieldset className={styles.fill} aria-busy={counts.isFetching}>
          <legend>{t('ai.fillFields')}</legend>
          <p className={styles.muted}>{t('ai.fillFieldsHint')}</p>
          <div className={styles.card}>
            {fields.map(field => (
              <div key={field.kind} className={styles.fillField}>
                <Checkbox
                  checked={field.empty > 0 && !excluded.includes(field.kind)}
                  disabled={field.empty === 0}
                  onCheckedChange={checked =>
                    setExcluded(
                      checked
                        ? excluded.filter(kind => kind !== field.kind)
                        : [...excluded, field.kind]
                    )
                  }
                >
                  {t(`ai.contentKind.${field.kind}`)}
                </Checkbox>
                <span className={styles.fillCount}>
                  {t('ai.fillEmptyCount', { count: field.empty })}
                  {field.awaiting_review > 0 && (
                    <span className={styles.address}>
                      {t('ai.fillAwaitingReview', {
                        total: format().number(field.awaiting_review)
                      })}
                    </span>
                  )}
                  {field.unavailable > 0 && (
                    <span className={styles.address}>
                      {t('ai.fillUnavailable', { total: format().number(field.unavailable) })}
                    </span>
                  )}
                </span>
              </div>
            ))}
            {counts.isPending && fill && (
              <p className={styles.fillField} role="status">
                {t('ai.fillCounting')}
              </p>
            )}
          </div>
        </fieldset>
        <Checkbox
          checked={overFallbacks}
          onCheckedChange={checked => setOverFallbacks(checked === true)}
        >
          <span>
            {t('ai.fillOverFallbacks')}
            <span className={styles.address}>{t('ai.fillOverFallbacksHint')}</span>
          </span>
        </Checkbox>

        <section aria-label={t('common.preview')} className={styles.preview}>
          <p className={styles.previewHead} role="status">
            <span className={styles.label}>{t('common.preview')}</span>
            <span className={styles.muted}>
              {`· ${
                sample.isPending
                  ? t('ai.fillSampling')
                  : shown
                    ? t('ai.fillSampleOf')
                    : t('ai.fillSampleHint')
              }`}
            </span>
          </p>
          <div className={styles.card}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t('common.record')}</th>
                  <th>{t('common.now')}</th>
                  <th>{t('catalog.after')}</th>
                </tr>
              </thead>
              <tbody>
                {shown?.items.map(row => (
                  <tr key={`${row.entity_id}:${row.kind}`}>
                    <td>
                      {row.title}
                      <span className={styles.address}>{labelOf(row)}</span>
                    </td>
                    <td className={isEmpty(row.before) ? styles.empty : undefined}>
                      {isEmpty(row.before) ? '—' : shownValue(row.before, typeOf(row))}
                      {!isEmpty(row.before) && (
                        <span className={styles.address}>{t('ai.fillFromFallback')}</span>
                      )}
                    </td>
                    <td className={row.error === null ? styles.after : styles.error}>
                      {row.error ?? shownValue(row.value, typeOf(row))}
                    </td>
                  </tr>
                ))}
                {!shown?.items.length && (
                  <tr>
                    <td colSpan={3} className={styles.empty}>
                      —
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
        <p className={styles.muted} role="status">
          {counts.data && !counts.isFetching
            ? total > 0
              ? t('ai.fillTotal', { values: totalText })
              : t('ai.fillNothing')
            : ''}
        </p>
        {error && (
          <p className={styles.error} role="alert">
            {errorMessage(error)}
          </p>
        )}
      </DialogBody>
      <DialogActions>
        <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
        <DialogSecondary
          disabled={!ready || sample.isPending}
          onClick={() =>
            fill &&
            sample.mutate({ ...fill, kinds, offset: shown?.next_offset ?? 0, of: sampleKey })
          }
        >
          {shown ? t('ai.fillNewSample') : t('common.preview')}
        </DialogSecondary>
        <DialogConfirm
          disabled={!ready || start.isPending}
          onClick={() => fill && start.mutate({ ...fill, kinds }, { onSuccess: onStarted })}
        >
          {start.isPending
            ? t('catalog.starting')
            : total > 0
              ? t('ai.fillGenerate', { values: totalText })
              : t('ai.fillGenerateNone')}
        </DialogConfirm>
      </DialogActions>
    </>
  );
};

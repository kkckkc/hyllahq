import { SegmentedControl } from '@hyllahq/components/SegmentedControl';
import { useState } from 'react';
import overview from '../channels/ChannelOverview.module.css';
import { columnRow, type ExportField } from '../channels/deliveryTemplateDraft';
import { FastPathFields } from '../channels/FastPathFields';
import { t } from '../i18n/i18n';
import { ColumnActions } from './ColumnActions';
import { ColumnsTable } from './ColumnsTable';
import { columnNamesOf } from './deliveryLabels';
import styles from './Targets.module.css';
import type { TargetDraft } from './useTargetDraft';

/** What a delivery looks like, and what is sent between deliveries. */
export const FileFields = ({
  draft,
  fields
}: {
  draft: TargetDraft;
  /** What the channel has to send; undefined until that is known */
  fields: ExportField[] | undefined;
}) => {
  const { channel, format, rules, columns, setColumns } = draft;
  // The columns that were chosen, so that a look at the other layout does not lose them
  const [kept, setKept] = useState(columns);
  const hasLayout = format !== 'amazon_listings';
  if (!hasLayout && !draft.canFastPath) return null;
  return (
    <section
      className={overview.panel}
      {...(hasLayout
        ? { 'aria-labelledby': 'target-file' }
        : { 'aria-label': t('channels.fastPath') })}
    >
      {hasLayout && (
        <div className={overview.blockHead}>
          <h2 id="target-file">{t('channels.deliveryLayout')}</h2>
          <div className={styles.columnHead}>
            <SegmentedControl
              label={t('channels.deliveryLayout')}
              options={[
                { value: 'automatic', label: t('targets.layoutAutomatic') },
                { value: 'manual', label: t('targets.layoutManual') }
              ]}
              value={columns === null ? 'automatic' : 'manual'}
              onValueChange={layout => {
                if (layout === 'manual') {
                  setColumns(columns ?? kept ?? [columnRow({ name: 'id', type: 'entity_id' })]);
                } else if (columns !== null) {
                  setKept(columns);
                  setColumns(null);
                }
              }}
            />
            {columns !== null && (
              <ColumnActions
                rows={columns}
                fields={fields}
                names={columnNamesOf(format)}
                onChange={setColumns}
              />
            )}
          </div>
        </div>
      )}
      {hasLayout && columns === null && <p className={styles.muted}>{t('targets.wholeExport')}</p>}
      {hasLayout && columns !== null && (
        <ColumnsTable
          rows={columns}
          rules={rules}
          fields={fields}
          names={columnNamesOf(format)}
          onChange={setColumns}
        />
      )}
      {draft.canFastPath && (
        <FastPathFields
          channel={channel}
          only={draft.offerFields}
          value={draft.fastPath}
          onChange={draft.setFastPath}
        />
      )}
    </section>
  );
};

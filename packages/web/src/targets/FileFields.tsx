import { DeliveryRuleEditor } from '../channels/DeliveryRuleEditor';
import type { ExportField } from '../channels/deliveryTemplateDraft';
import { FastPathFields } from '../channels/FastPathFields';
import { t } from '../i18n/i18n';
import { ColumnsTable } from './ColumnsTable';
import { columnNamesOf } from './deliveryLabels';
import styles from './Targets.module.css';
import type { TargetDraft } from './useTargetDraft';

/** What a delivery looks like, what it is checked for, and what is sent between deliveries. */
export const FileFields = ({
  draft,
  fields
}: {
  draft: TargetDraft;
  /** What the channel has to send; undefined until that is known */
  fields: ExportField[] | undefined;
}) => {
  const { channel, format, rules } = draft;
  return (
    <>
      {format !== 'amazon_listings' && (
        <ColumnsTable
          channel={channel.code}
          rows={draft.columns}
          rules={rules}
          fields={fields}
          names={columnNamesOf(format)}
          onChange={draft.setColumns}
        />
      )}
      <details className={styles.more} open={format === 'amazon_listings' || undefined}>
        <summary>{t('targets.rulesOf', { count: rules.length })}</summary>
        <DeliveryRuleEditor rows={rules} onChange={draft.setRules} />
      </details>
      {draft.canFastPath && (
        <FastPathFields
          channel={channel}
          only={draft.offerFields}
          value={draft.fastPath}
          onChange={draft.setFastPath}
        />
      )}
    </>
  );
};

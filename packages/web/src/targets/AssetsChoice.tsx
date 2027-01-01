import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { SegmentedControl } from '@hyllahq/components/SegmentedControl';
import { t } from '../i18n/i18n';
import styles from './Targets.module.css';
import type { TargetDraft } from './useTargetDraft';

const hintOf = ({ assets, format, columns }: TargetDraft) => {
  if (columns !== null) return assets === 'files' ? t('targets.assetPathsInColumns') : null;
  if (assets === 'none') return null;
  if (assets === 'files') {
    return t(format === 'csv' ? 'targets.assetFilesInCsv' : 'targets.assetFilesInJson');
  }
  return t(format === 'csv' ? 'targets.assetsInCsv' : 'targets.assetsInJson');
};

/** What a file has of the assets of records, and where their own files go when they are uploaded. */
export const AssetsChoice = ({ draft }: { draft: TargetDraft }) => {
  const { assets, columns, canUploadAssets } = draft;
  const hint = hintOf(draft);
  const isManual = columns !== null;
  return (
    <div className={styles.group}>
      <div className={styles.assetsChoice}>
        <span>{t('targets.assets')}</span>
        <SegmentedControl
          label={t('targets.assets')}
          options={[
            // The columns decide whether there are any
            ...(isManual ? [] : [{ value: 'none' as const, label: t('targets.assetsNone') }]),
            { value: 'links', label: t('targets.assetsLinks') },
            ...(canUploadAssets
              ? [{ value: 'files' as const, label: t('targets.assetsFiles') }]
              : [])
          ]}
          value={isManual && assets === 'none' ? 'links' : assets}
          onValueChange={draft.setAssets}
        />
      </div>
      {hint !== null && <span className={styles.muted}>{hint}</span>}
      {assets === 'files' && (
        <Field>
          <FieldLabel>{t('targets.assetsFolder')}</FieldLabel>
          <Input
            value={draft.assetsFolder}
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
            onChange={event => draft.setAssetsFolder(event.target.value)}
          />
          <FieldDescription>{t('targets.assetsFolderHint')}</FieldDescription>
        </Field>
      )}
    </div>
  );
};

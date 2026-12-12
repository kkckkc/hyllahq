import {
  ASSET_LICENCES,
  ASSET_SOURCES,
  type Asset,
  type AssetLicence,
  type AssetSource
} from '@hyllahq/api-types/assetsContract';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useToast } from '@hyllahq/components/Toast';
import { useEffect, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { LICENCE_LABELS, rightsBadge, SOURCE_LABELS } from './assetFormat';
import { useUpdateAsset } from './assetQueries';
import styles from './AssetLibraryPage.module.css';

type TextField = 'licence_holder' | 'licence_note';

/** A text kept when it is left, so that half a note is not saved on every key. */
const TextRight = ({
  asset,
  field,
  label,
  canEdit,
  save
}: {
  asset: Asset;
  field: TextField;
  label: string;
  canEdit: boolean;
  save: (change: Record<string, unknown>) => void;
}) => {
  const current = asset[field] ?? '';
  const [text, setText] = useState(current);
  useEffect(() => setText(current), [current]);
  if (!canEdit && text === '') return null;
  return (
    <div className={styles.rightsRow}>
      <span className={styles.label}>{label}</span>
      <Input
        size="sm"
        aria-label={label}
        value={text}
        disabled={!canEdit}
        onChange={event => setText(event.target.value)}
        onBlur={() => {
          const trimmed = text.trim();
          if (trimmed !== current) save({ [field]: trimmed === '' ? null : trimmed });
        }}
      />
    </div>
  );
};

/** Where an asset comes from, its licence and the last day it may be used. */
export const RightsPanel = ({ asset, canEdit }: { asset: Asset; canEdit: boolean }) => {
  const workspace = useWorkspaceId();
  const update = useUpdateAsset(workspace);
  const toasts = useToast();
  const badge = rightsBadge(asset);
  const expiryLabel = asset.kind === 'document' ? 'Valid until' : 'Expires';

  const save = (change: Record<string, unknown>) =>
    update.mutate(
      { id: asset.id, ...change },
      {
        onError: error =>
          toasts.add({
            title: 'Could not save the usage rights',
            description: errorMessage(error)
          })
      }
    );

  return (
    <div className={styles.rights}>
      {badge !== null && (
        <span className={styles.badge} data-status={badge.status}>
          {badge.text}
        </span>
      )}
      <div className={styles.rightsRow}>
        <span className={styles.label}>Source</span>
        <Select
          items={ASSET_SOURCES.map(value => ({ value, label: SOURCE_LABELS[value] }))}
          value={asset.source}
          disabled={!canEdit}
          onValueChange={value => save({ source: value as AssetSource })}
        >
          <SelectTrigger aria-label="Source" size="sm" />
          <SelectContent>
            {ASSET_SOURCES.map(value => (
              <SelectItem key={value} value={value}>
                {SOURCE_LABELS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className={styles.rightsRow}>
        <span className={styles.label}>Licence</span>
        <Select
          items={ASSET_LICENCES.map(value => ({ value, label: LICENCE_LABELS[value] }))}
          value={asset.licence}
          disabled={!canEdit}
          onValueChange={value => save({ licence: value as AssetLicence })}
        >
          <SelectTrigger aria-label="Licence" size="sm" />
          <SelectContent>
            {ASSET_LICENCES.map(value => (
              <SelectItem key={value} value={value}>
                {LICENCE_LABELS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <TextRight
        asset={asset}
        field="licence_holder"
        label="Licence holder"
        canEdit={canEdit}
        save={save}
      />
      <TextRight asset={asset} field="licence_note" label="Note" canEdit={canEdit} save={save} />
      <div className={styles.rightsRow}>
        <span className={styles.label}>{expiryLabel}</span>
        <Input
          size="sm"
          aria-label={expiryLabel}
          type="date"
          value={asset.expires_at ?? ''}
          disabled={!canEdit}
          onChange={event =>
            save({ expires_at: event.target.value === '' ? null : event.target.value })
          }
        />
      </div>
    </div>
  );
};

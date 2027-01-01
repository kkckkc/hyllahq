import type { Asset } from '@hyllahq/api-types/assetsContract';
import { Button } from '@hyllahq/components/Button';
import { ORPCError } from '@orpc/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Preview } from '../assets/AssetPreview';
import { assetQuery } from '../assets/assetQueries';
import { PickAssetDialog } from '../assets/PickAssetDialog';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './assetReference.module.css';
import { noSettings, textDrafts } from './drafts';
import { defineWidget, type InputProps } from './widget';

/** The asset with the id, or why it cannot be shown. */
const ReferencedAsset = ({ id }: { id: string }) => {
  const { data: asset, error, refetch } = useQuery(assetQuery(useWorkspaceId(), id));
  // An asset deleted since it was read is gone, even though its data is still here
  const missing = error instanceof ORPCError && error.status === 404;
  if (asset && !missing) {
    return (
      <div className={styles.asset}>
        <span className={styles.thumbnail}>
          <Preview asset={asset} size="card" />
        </span>
        <span className={styles.name} title={asset.name}>
          {asset.name}
        </span>
      </div>
    );
  }
  if (!error) return <p className={styles.muted}>{t('common.loading')}</p>;
  return (
    <div className={styles.problem} role="alert">
      <span>{t(missing ? 'attributeTypes.assetMissing' : 'attributeTypes.assetNotLoaded')}</span>
      {missing ? (
        <span className={styles.stored}>{t('attributeTypes.storedValue', { value: id })}</span>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          tone="neutral"
          onClick={() => void refetch()}
        >
          {t('catalog.tryAgain')}
        </Button>
      )}
    </div>
  );
};

// Shows the asset the value points at; the value itself stays its id
const ValueField = ({ attribute, draft, disabled, onChange }: InputProps) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [picking, setPicking] = useState(false);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const id = draft.kind === 'text' ? draft.text.trim() : '';

  const pick = (asset: Asset) => {
    queryClient.setQueryData(assetQuery(workspace, asset.id).queryKey, asset);
    onChange({ kind: 'text', text: asset.id });
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would take over the state of the field around it
    <div role="group" aria-label={attribute.label} className={styles.field}>
      {id === '' ? (
        <p className={styles.muted}>{t('attributeTypes.noAsset')}</p>
      ) : (
        <ReferencedAsset key={id} id={id} />
      )}
      {!disabled && (
        <div className={styles.actions}>
          {/* One button for both, so that it has the focus again when the dialog closes */}
          <Button
            ref={chooseRef}
            type="button"
            size="sm"
            variant="outline"
            tone="neutral"
            onClick={() => setPicking(true)}
          >
            {id === '' ? t('assets.chooseAsset') : t('assets.replace')}
          </Button>
          {id !== '' && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              tone="neutral"
              onClick={() => {
                onChange({ kind: 'text', text: '' });
                // This button goes away
                chooseRef.current?.focus();
              }}
            >
              {t('catalog.clear')}
            </Button>
          )}
        </div>
      )}
      {picking && !disabled && (
        <PickAssetDialog current={id} onPick={pick} onClose={() => setPicking(false)} />
      )}
    </div>
  );
};

export const assetReferenceWidget = defineWidget({
  Input: ValueField,
  ...textDrafts,
  settings: noSettings,
  sample: () => ['insulation_diagram.png', '']
});

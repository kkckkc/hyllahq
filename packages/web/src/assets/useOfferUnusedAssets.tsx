import type { Asset } from '@hyllahq/api-types/assetsContract';
import { useToast } from '@hyllahq/components/Toast';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCanSomewhere, useMustPropose } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { useDeleteUnused } from './assetQueries';
import { deletableAssets } from './unusedAssets';

/** Longer than other toasts, as this one asks for a decision. */
const OFFER_TIMEOUT_MS = 15_000;

/**
 * Offers to delete assets that were just unlinked, when no record links them any more. Call
 * `offer` once the unlink is saved, and render `dialog`, which confirms before anything is deleted.
 */
export const useOfferUnusedAssets = () => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const remove = useDeleteUnused(workspace);
  const canEdit = useCanSomewhere('data.edit');
  // The server refuses to delete for users who may only propose
  const canDelete = !useMustPropose().all && canEdit;
  const [confirming, setConfirming] = useState<readonly Asset[] | null>(null);

  // The offer opens the dialog rendered here, so it goes when the page does
  const mounted = useRef(false);
  const offered = useRef<string[]>([]);
  const close = useRef(toasts.close);
  close.current = toasts.close;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const id of offered.current) close.current(id);
      offered.current = [];
    };
  }, []);

  const offer = async (unlinked: readonly Asset[]) => {
    if (!canDelete || unlinked.length === 0) return;
    let unused: Asset[];
    try {
      unused = deletableAssets(
        await Promise.all(unlinked.map(asset => api.assets.get({ workspace, id: asset.id })))
      );
    } catch {
      // The unlink is saved; without knowing the use of the assets there is nothing to offer
      return;
    }
    const [first] = unused;
    if (first === undefined || !mounted.current) return;
    const id = toasts.add({
      title:
        unused.length === 1
          ? t('assets.noLongerLinked', { name: first.name })
          : t('assets.assetsNoLongerLinked', { count: unused.length }),
      timeout: OFFER_TIMEOUT_MS,
      actionProps: {
        children: t('assets.deleteAssets', { count: unused.length }),
        onClick: () => {
          toasts.close(id);
          setConfirming(unused);
        }
      }
    });
    offered.current.push(id);
  };

  const confirmDelete = (assets: readonly Asset[]) =>
    remove.mutate(
      assets.map(asset => asset.id),
      {
        onSuccess: ({ deleted, skipped }) => {
          setConfirming(null);
          const [only] = assets;
          const kept =
            skipped.length > 0
              ? t('assets.keptLinkedOrGone', { count: skipped.length })
              : undefined;
          if (deleted.length === 0) toasts.add({ title: kept });
          else
            toasts.add({
              title:
                assets.length === 1 && only
                  ? t('assets.deleted', { asset: only.name })
                  : t('assets.deletedAssets', { count: deleted.length }),
              ...(kept === undefined ? {} : { description: kept })
            });
        }
      }
    );

  const [single] = confirming ?? [];
  const dialog = confirming !== null && single !== undefined && (
    <ConfirmDialog
      open
      title={
        confirming.length === 1
          ? t('assets.delete2', { asset: single.name })
          : t('assets.deleteUnused', { count: confirming.length })
      }
      description={t(
        confirming.length === 1 ? 'assets.theAssetIsDeletedAnd' : 'assets.theAssetsAreDeletedAnd'
      )}
      error={remove.error ? errorMessage(remove.error) : undefined}
      pending={remove.isPending}
      confirmLabel={t('common.delete')}
      onConfirm={() => confirmDelete(confirming)}
      onClose={() => {
        setConfirming(null);
        remove.reset();
      }}
    />
  );

  return { offer, dialog };
};

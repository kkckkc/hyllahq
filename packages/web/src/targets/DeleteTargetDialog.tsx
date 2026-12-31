import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { errorMessage } from '../attributes/attributeQueries';
import { useDeliveryMutations } from '../channels/deliveryQueries';
import { t } from '../i18n/i18n';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

export const DeleteTargetDialog = ({
  target,
  onClose,
  onDeleted
}: {
  target: DeliveryTarget;
  onClose: () => void;
  onDeleted?: () => void;
}) => {
  const { remove } = useDeliveryMutations(useWorkspaceId(), target.channel);
  return (
    <ConfirmDialog
      open
      title={t('common.delete2', { deleting: target.name })}
      description={t('targets.deleteHelp')}
      error={remove.error ? errorMessage(remove.error) : undefined}
      pending={remove.isPending}
      confirmLabel={t('common.delete')}
      onConfirm={() =>
        // Not a callback of mutate(): those are dropped once the target is gone from the page
        void remove.mutateAsync(target.id).then(
          () => onDeleted?.(),
          // Shown in the dialog
          () => undefined
        )
      }
      onClose={onClose}
    />
  );
};

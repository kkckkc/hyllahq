import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { Link } from '@tanstack/react-router';
import { useCan } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { recurrenceText } from '../recurring/recurrenceText';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The live delivery a target belongs to and when it runs; a link for those who may open it. */
export const LiveDeliveryLink = ({
  delivery: { id, name, recurrence, paused }
}: {
  delivery: NonNullable<DeliveryTarget['live_delivery']>;
}) => {
  const workspace = useWorkspaceId();
  const canOpen = useCan('schema.edit');
  return (
    <>
      {canOpen ? (
        <Link to="/$workspace/live-deliveries/$id" params={{ workspace, id }}>
          {name}
        </Link>
      ) : (
        name
      )}
      {` · ${paused ? t('channels.deliveryPaused') : recurrenceText(recurrence)}`}
    </>
  );
};

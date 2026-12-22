import { Link } from '@tanstack/react-router';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The label of a page the inbox opens, which leads back to the inbox. */
export const InboxEyebrow = () => {
  const workspace = useWorkspaceId();
  return (
    <Link to="/$workspace/inbox" params={{ workspace }} search={{}}>
      {`← ${t('common.inbox')}`}
    </Link>
  );
};

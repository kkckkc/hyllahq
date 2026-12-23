import type { IdentifierType } from '@hyllahq/api-types/identifierTypes';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogConfirm } from '@hyllahq/components/DialogButtons';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const SHOWN = 50;

/** The records that have identifiers of a type, to look at before removing it. */
export const IdentifierUseDialog = ({
  entityTypeId,
  identifierType,
  onClose
}: {
  entityTypeId: string;
  identifierType: IdentifierType;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const records = useQuery({
    queryKey: ['entities', 'identifierUse', workspace, entityTypeId, identifierType.code],
    queryFn: () =>
      api.entities.search({
        workspace,
        entity_type_id: entityTypeId,
        identifier_system: identifierType.code,
        limit: SHOWN
      })
  });
  const total = records.data?.total ?? 0;
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('entities.recordsWithIdentifier', { label: identifierType.label })}
          </DialogTitle>
          <DialogDescription>{t('entities.recordsWithIdentifierHint')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {records.error && <p role="alert">{errorMessage(records.error)}</p>}
          <ul>
            {records.data?.items.map(({ entity, title }) => (
              <li key={entity.id}>
                <Link
                  to="/$workspace/catalog/$entityTypeId/$entityId"
                  params={{ workspace, entityTypeId, entityId: entity.id }}
                >
                  {title}
                </Link>
              </li>
            ))}
          </ul>
          {total > SHOWN && <p>{t('entities.firstOfRecords', { shown: SHOWN, total })}</p>}
        </DialogBody>
        <DialogActions>
          <DialogConfirm onClick={onClose}>{t('common.close')}</DialogConfirm>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};

import { narrowRoles, type TypeAssetRoles } from '@hyllahq/api-types/allowedAssetRoles';
import type { DocumentRequirement } from '@hyllahq/api-types/requirementsContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { assetRolesQuery } from '../assets/entityAssetQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { hasDocument, toggleDocument } from './entityTypeDraft';
import styles from './EntityTypesPage.module.css';

/**
 * A table of the asset roles that take documents (certificate, test report, ...), with one column
 * per channel to say whether a record needs a valid document in the role there. What the entity
 * type requires is shown checked and locked, since a family can tighten a requirement but never
 * loosen it.
 */
export const DocumentRequirementsEditor = ({
  assetRoles,
  channels,
  value,
  inherited = [],
  editable,
  onChange
}: {
  /** The roles records of the type accept, as only those can be required. */
  assetRoles: TypeAssetRoles;
  channels: { code: string; label: string }[];
  value: DocumentRequirement[];
  inherited?: DocumentRequirement[];
  editable: boolean;
  onChange: (requirements: DocumentRequirement[]) => void;
}) => {
  const workspace = useWorkspaceId();
  const roles = useQuery(assetRolesQuery(workspace));
  const documentRoles = narrowRoles(roles.data ?? [], assetRoles).filter(role =>
    role.kinds.includes('document')
  );
  if (channels.length === 0)
    return <span className={styles.muted}>{t('entities.noChannelsYet')}</span>;
  if (documentRoles.length === 0 && roles.data?.some(role => role.kinds.includes('document')))
    return <span className={styles.muted}>{t('entities.noDocumentRolesAccepted')}</span>;
  if (documentRoles.length === 0)
    return <span className={styles.muted}>{t('entities.noDocumentRolesYet')}</span>;

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('entities.documentRole')}</TableHead>
          {channels.map(channel => (
            <TableHead key={channel.code} className={styles.channelColumn}>
              {channel.label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {documentRoles.map(role => (
          <TableRow key={role.code} className={styles.plainRow}>
            <TableCell>
              <span className={styles.name}>
                {role.label}
                <span className={styles.code}>{role.code}</span>
              </span>
            </TableCell>
            {channels.map(channel => {
              const key = { channel: channel.code, role_code: role.code };
              const locked = hasDocument(inherited, key);
              return (
                <TableCell key={channel.code} className={styles.channelColumn}>
                  <Checkbox
                    aria-label={t('entities.documentRequiredIn', {
                      role: role.label,
                      channel: channel.label
                    })}
                    checked={locked || hasDocument(value, key)}
                    disabled={locked || !editable}
                    onCheckedChange={() => onChange(toggleDocument(value, key))}
                  />
                </TableCell>
              );
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

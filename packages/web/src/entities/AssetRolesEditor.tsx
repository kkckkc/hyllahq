import type { TypeAssetRoles } from '@hyllahq/api-types/allowedAssetRoles';
import type { AssetRole } from '@hyllahq/api-types/assetLinksContract';
import { ASSET_KINDS, type AssetKind } from '@hyllahq/api-types/assetsContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Radio, RadioGroup } from '@hyllahq/components/RadioGroup';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { t } from '../i18n/i18n';
import styles from './EntityTypesPage.module.css';
import { acceptsKind, everyRole, toggleRoleKind } from './typeAssetRolesDraft';

const kindTitle = (kind: AssetKind) =>
  kind === 'image'
    ? t('assets.images')
    : kind === 'video'
      ? t('common.video')
      : t('common.documents');

/**
 * Which asset roles records of a type accept: every role, or only those chosen, each with the
 * kinds of asset it is accepted with.
 */
export const AssetRolesEditor = ({
  roles,
  value,
  editable,
  onChange
}: {
  roles: readonly AssetRole[];
  value: TypeAssetRoles;
  editable: boolean;
  onChange: (value: TypeAssetRoles) => void;
}) => (
  <>
    <RadioGroup
      aria-label={t('entities.acceptedAssetRoles')}
      value={value === null ? 'every' : 'chosen'}
      disabled={!editable}
      onValueChange={choice => onChange(choice === 'every' ? null : everyRole(roles))}
    >
      <Radio value="every">{t('entities.everyAssetRole')}</Radio>
      <Radio value="chosen">{t('entities.onlyChosenAssetRoles')}</Radio>
    </RadioGroup>
    {value?.length === 0 && <p className={styles.muted}>{t('entities.noAssetRolesChosen')}</p>}
    {value !== null && (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('common.role')}</TableHead>
            {ASSET_KINDS.map(kind => (
              <TableHead key={kind} className={styles.channelColumn}>
                {kindTitle(kind)}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {roles.map(role => (
            <TableRow key={role.code} className={styles.plainRow}>
              <TableCell>
                <span className={styles.name}>
                  {role.label}
                  <span className={styles.code}>{role.code}</span>
                </span>
              </TableCell>
              {ASSET_KINDS.map(kind => (
                <TableCell key={kind} className={styles.channelColumn}>
                  {/* Only the kinds the role takes in the workspace can be accepted */}
                  {role.kinds.includes(kind) && (
                    <Checkbox
                      aria-label={t('entities.acceptsKindInRole', {
                        role: role.label,
                        kind: kindTitle(kind)
                      })}
                      checked={acceptsKind(value, role, kind)}
                      disabled={!editable}
                      onCheckedChange={() => onChange(toggleRoleKind(value, role, kind))}
                    />
                  )}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    )}
  </>
);

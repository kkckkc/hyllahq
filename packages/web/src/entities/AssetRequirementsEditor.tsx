import { narrowRoles, type TypeAssetRoles } from '@hyllahq/api-types/allowedAssetRoles';
import type {
  AssetRequirement,
  AssetRequirementStrictness
} from '@hyllahq/api-types/requirementsContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { NumberField } from '@hyllahq/components/NumberField';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@hyllahq/components/Popover';
import { Switch } from '@hyllahq/components/Switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { assetKindTitle } from '../assets/assetKindTitle';
import { assetRolesQuery } from '../assets/entityAssetQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { type AssetKey, assetSettingOf, setAsset } from './assetRequirementsDraft';
import styles from './EntityTypesPage.module.css';

/** One role in one channel: whether assets are required, how many, and whether they block. */
const RequirementCell = ({
  name,
  title,
  setting,
  inherited,
  single,
  editable,
  onChange
}: {
  /** What the cell is about, for assistive technology. */
  name: string;
  title: string;
  setting: AssetRequirementStrictness | null;
  inherited: AssetRequirementStrictness | null;
  /** The role holds one asset, so that no more can be required. */
  single: boolean;
  editable: boolean;
  onChange: (setting: AssetRequirementStrictness | null) => void;
}) => (
  <span className={styles.requirementCell}>
    <Checkbox
      aria-label={name}
      checked={setting !== null}
      disabled={inherited !== null || !editable}
      onCheckedChange={checked => onChange(checked ? { min_count: 1, blocking: true } : null)}
    />
    {setting !== null && (
      <Popover>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              tone="neutral"
              size="sm"
              disabled={!editable}
              aria-label={t('entities.assetSettingOf', {
                name,
                setting: `${t('entities.assetMinimum', { count: setting.min_count })}, ${
                  setting.blocking ? t('entities.assetBlocks') : t('entities.assetQualityOnly')
                }`
              })}
            />
          }
        >
          {t('entities.assetMinimum', { count: setting.min_count })} ·{' '}
          {setting.blocking ? t('entities.assetBlocks') : t('entities.assetQualityOnly')}
        </PopoverTrigger>
        <PopoverContent>
          <PopoverTitle>{title}</PopoverTitle>
          <div className={styles.requirementSettings}>
            {!single && (
              <NumberField
                label={t('entities.assetMinimumLabel')}
                min={inherited?.min_count ?? 1}
                max={1000}
                step={1}
                value={setting.min_count}
                onValueChange={min_count => {
                  if (min_count !== null) onChange({ ...setting, min_count });
                }}
              />
            )}
            <Switch
              size="sm"
              description={t('entities.assetBlockingHint')}
              checked={setting.blocking}
              disabled={inherited?.blocking === true}
              onCheckedChange={blocking => onChange({ ...setting, blocking })}
            >
              {t('entities.assetBlocking')}
            </Switch>
            {inherited !== null && (
              <p className={styles.muted}>{t('entities.assetInheritedHint')}</p>
            )}
          </div>
        </PopoverContent>
      </Popover>
    )}
  </span>
);

/**
 * A grid of the asset roles that records of the type accept, once for each kind of asset the role
 * takes, with one column per channel to say what a record needs in the role there. What the entity
 * type requires is shown checked and locked, since a family can tighten a requirement but never
 * loosen it.
 */
export const AssetRequirementsEditor = ({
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
  value: AssetRequirement[];
  /** What the type of a family requires. */
  inherited?: AssetRequirement[];
  editable: boolean;
  onChange: (requirements: AssetRequirement[]) => void;
}) => {
  const workspace = useWorkspaceId();
  const roles = useQuery(assetRolesQuery(workspace));
  const accepted = narrowRoles(roles.data ?? [], assetRoles);
  if (channels.length === 0)
    return <span className={styles.muted}>{t('entities.noChannelsYet')}</span>;
  if (roles.data !== undefined && accepted.length === 0)
    return <span className={styles.muted}>{t('entities.noAssetRolesAccepted')}</span>;

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('common.role')}</TableHead>
          {channels.map(channel => (
            <TableHead key={channel.code} className={styles.channelColumn}>
              {channel.label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {accepted.flatMap(role =>
          role.kinds.map(kind => {
            const label =
              role.kinds.length > 1
                ? t('entities.acceptsKindInRole', { role: role.label, kind: assetKindTitle(kind) })
                : role.label;
            return (
              <TableRow key={`${role.code}/${kind}`} className={styles.plainRow}>
                <TableCell>
                  <span className={styles.name}>
                    {label}
                    <span className={styles.code}>{role.code}</span>
                  </span>
                </TableCell>
                {channels.map(channel => {
                  const key: AssetKey = { channel: channel.code, role_code: role.code, kind };
                  return (
                    <TableCell key={channel.code} className={styles.channelColumn}>
                      <RequirementCell
                        name={t('entities.assetRequiredIn', {
                          role: label,
                          channel: channel.label
                        })}
                        title={`${label} · ${channel.label}`}
                        setting={assetSettingOf(value, inherited, key)}
                        inherited={assetSettingOf([], inherited, key)}
                        single={role.single}
                        editable={editable}
                        onChange={setting => onChange(setAsset(value, inherited, key, setting))}
                      />
                    </TableCell>
                  );
                })}
              </TableRow>
            );
          })
        )}
      </TableBody>
    </Table>
  );
};

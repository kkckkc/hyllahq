import { assetIssueTitle } from './assetIssueTitle';
import { formatStoredValue } from '../attributeTypes/formatStoredValue';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { EntityTree, EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import type {
  ChannelReadiness,
  ReadinessIssue,
  ReadinessStatus
} from '@hyllahq/api-types/readinessContract';
import type { VariantDefinition } from '@hyllahq/api-types/variantDefinitionsContract';
import { Button } from '@hyllahq/components/Button';
import { RefreshIcon } from '@hyllahq/components/icons';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { localesQuery } from '../locales/localeQueries';
import { errorMessage } from '../attributes/attributeQueries';
import { Preview } from '../assets/AssetLibraryPage';
import { assetPreviewQuery } from '../assets/channelAssetQueries';
import { assetRolesQuery, entityAssetsQuery } from '../assets/entityAssetQueries';
import { format, t } from '../i18n/i18n';
import { useCan } from '../auth/workspaceAccess';
import { rulesQuery } from '../rules/ruleQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { AmazonStatus } from './AmazonStatus';
import { MerchantStatus } from './MerchantStatus';
import { GdsnStatus } from './GdsnStatus';
import { type FixAction, fixesOf } from './readinessFix';
import { readinessPreviewQuery, readinessQuery, useDismissRejection } from './readinessQueries';
import styles from './ReadinessPanel.module.css';
import { buildMatrix, variantLabel } from './variantTree';

/** The blocking issues of the channels that send the record, for the tab's count. */
export const blockingCount = (channels: readonly ChannelReadiness[]) =>
  channels
    .filter(channel => channel.included)
    .reduce(
      (sum, channel) => sum + channel.issues.filter(issue => issue.severity === 'blocking').length,
      0
    );

/** The issues of the channels that send the record that do not block, for the tab's count. */
export const warningCount = (channels: readonly ChannelReadiness[]) =>
  channels
    .filter(channel => channel.included)
    .reduce(
      (sum, channel) => sum + channel.issues.filter(issue => issue.severity !== 'blocking').length,
      0
    );

const badgeText = (channel: ChannelReadiness) => {
  if (!channel.included) return t('readiness.notInCatalog');
  const blocking = channel.issues.filter(issue => issue.severity === 'blocking').length;
  if (blocking > 0) return t('readiness.blocking', { count: blocking });
  const warnings = channel.issues.length;
  return warnings > 0 ? t('readiness.warnings', { count: warnings }) : t('readiness.ready');
};

const statusLabel = (status: ReadinessStatus) =>
  status === 'blocked'
    ? t('readiness.statusBlocked')
    : status === 'warning'
      ? t('readiness.statusWarning')
      : t('readiness.statusReady');

const formatValue = (value: unknown): string => formatStoredValue(value, undefined);

type Props = {
  entityId: string;
  entityTypeId: string;
  tree: EntityTree | undefined;
  definition: VariantDefinition | undefined;
  attributes: readonly Attribute[];
  channels: readonly Channel[];
  /** Whether the user can edit the record's values, as the record's catalogs allow. */
  canEdit: boolean;
};

/** Whether the record is ready for each channel, what blocks it, and what the channel receives. */
export const ReadinessPanel = ({
  entityId,
  entityTypeId,
  tree,
  definition,
  attributes,
  channels,
  canEdit
}: Props) => {
  const workspace = useWorkspaceId();
  const readiness = useQuery(readinessQuery(workspace, entityId));
  const [selected, setSelected] = useState<string | null>(null);
  const list = readiness.data?.channels ?? [];
  const current =
    list.find(channel => channel.channel === selected) ??
    list.find(channel => channel.included && channel.status === 'blocked') ??
    list[0];

  const labelOf = (code: string) => channels.find(channel => channel.code === code)?.label ?? code;

  return (
    <div className={styles.panel}>
      <div className={styles.bar}>
        <span className={styles.spacer} />
        <Button
          variant="outline"
          tone="neutral"
          size="sm"
          disabled={readiness.isFetching}
          onClick={() => void readiness.refetch()}
        >
          <RefreshIcon />
          {t('readiness.checkAgain')}
        </Button>
      </div>
      {readiness.error && <p className={styles.error}>{errorMessage(readiness.error)}</p>}
      {readiness.data && list.length === 0 && (
        <p className={styles.empty}>{t('readiness.noChannels')}</p>
      )}
      {current && (
        <div className={styles.columns}>
          <nav aria-label={t('common.channels')} className={styles.channels}>
            {list.map(channel => {
              const percent =
                channel.passed + channel.issues.length === 0
                  ? 100
                  : Math.round(
                      (100 * channel.passed) /
                        (channel.passed +
                          channel.issues.filter(issue => issue.severity === 'blocking').length)
                    );
              return (
                <button
                  key={channel.channel}
                  type="button"
                  className={styles.channel}
                  aria-current={channel.channel === current.channel ? 'true' : undefined}
                  onClick={() => setSelected(channel.channel)}
                >
                  <span className={styles.channelHead}>
                    <span className={styles.channelName}>{labelOf(channel.channel)}</span>
                    <span
                      className={styles.badge}
                      data-status={channel.included ? channel.status : 'excluded'}
                    >
                      {badgeText(channel)}
                    </span>
                  </span>
                  {channel.included && (
                    <span className={styles.bar_track} aria-hidden="true">
                      <span
                        className={styles.bar_fill}
                        data-status={channel.status}
                        style={{ width: `${percent}%` }}
                      />
                    </span>
                  )}
                  <span className={styles.locales}>
                    {channel.locales
                      .filter(item => item.locale !== '')
                      .map(item => (
                        <span
                          key={item.locale}
                          className={styles.localeChip}
                          data-status={channel.included ? item.status : 'excluded'}
                          title={statusLabel(item.status)}
                        >
                          {item.locale}
                        </span>
                      ))}
                  </span>
                </button>
              );
            })}
          </nav>
          <Issues
            key={current.channel}
            readiness={current}
            channelLabel={labelOf(current.channel)}
            entityId={entityId}
            entityTypeId={entityTypeId}
            items={tree?.items ?? []}
            attributes={attributes}
            canEdit={canEdit}
          />
          <Receives
            key={`preview:${current.channel}`}
            readiness={current}
            channel={channels.find(channel => channel.code === current.channel)}
            channelLabel={labelOf(current.channel)}
            entityId={entityId}
            items={tree?.items ?? []}
            definition={definition}
            attributes={attributes}
          />
        </div>
      )}
    </div>
  );
};

const Issues = ({
  readiness,
  channelLabel,
  entityId,
  entityTypeId,
  items,
  attributes,
  canEdit
}: {
  readiness: ChannelReadiness;
  channelLabel: string;
  entityId: string;
  entityTypeId: string;
  items: readonly EntityTreeItem[];
  attributes: readonly Attribute[];
  canEdit: boolean;
}) => {
  const workspace = useWorkspaceId();
  const isAdmin = useCan('schema.edit');
  const dismiss = useDismissRejection(workspace, entityId);
  const assetLinks = useQuery(entityAssetsQuery(workspace, entityId));
  const roles = useQuery(assetRolesQuery(workspace));
  const rules = useQuery({
    ...rulesQuery(workspace),
    enabled: isAdmin && readiness.issues.some(({ code }) => code === 'check')
  });
  const roleLabel = (code: string | null) =>
    roles.data?.find(role => role.code === code)?.label ?? code ?? '';
  const blocking = readiness.issues.filter(issue => issue.severity === 'blocking');
  const warnings = readiness.issues.filter(issue => issue.severity === 'warning');

  const attributeLabel = (id: string | null) =>
    attributes.find(attribute => attribute.id === id)?.label ?? id ?? '';
  const nameOf = (id: string) => {
    const item = items.find(candidate => candidate.id === id);
    if (!item) return id;
    return item.level === 0 ? (item.title ?? id) : variantLabel(item, items, attributes);
  };

  const title = readiness.included
    ? blocking.length > 0
      ? t('readiness.titleBlocked', { channel: channelLabel, count: blocking.length })
      : warnings.length > 0
        ? t('readiness.titleWarning', { channel: channelLabel, count: warnings.length })
        : t('readiness.titleReady', { channel: channelLabel })
    : t('readiness.titleNotIncluded', { channel: channelLabel });
  const lead = !readiness.included
    ? t('readiness.leadNotIncluded', { channel: channelLabel })
    : blocking.length > 0
      ? t('readiness.leadBlocked')
      : t('readiness.leadReady', { channel: channelLabel });

  const issueTitle = (issue: ReadinessIssue) => {
    const attribute = attributeLabel(issue.attribute_id);
    switch (issue.code) {
      case 'required':
        return t('readiness.required', { attribute });
      case 'fallback':
        return t('readiness.fallback', { attribute, locale: issue.locale ?? '' });
      case 'invalid':
        return t('readiness.invalid', { attribute });
      case 'rule_warning':
        return t('readiness.ruleWarning', { attribute });
      case 'check':
        return issue.message ?? issue.rule_name ?? '';
      case 'asset_rule':
        return t('readiness.assetRule');
      case 'alt_text': {
        const name = assetLinks.data?.find(link => link.id === issue.asset_link_id)?.asset.name;
        return name === undefined
          ? t('readiness.altText', { locale: issue.locale ?? '' })
          : t('readiness.altTextOf', { name, locale: issue.locale ?? '' });
      }
      case 'asset':
        return assetIssueTitle(issue, roleLabel(issue.asset_role));
      case 'rejected':
        return issue.rejection?.field
          ? t('readiness.rejectedField', { field: issue.rejection.field })
          : t('readiness.rejected');
      case 'category':
        return t('readiness.category');
      case 'archived_component':
        return t('readiness.archivedComponent', {
          title: issue.component_title ?? t('readiness.archivedComponentUntitled')
        });
    }
  };

  const issueDetail = (issue: ReadinessIssue) => {
    if (issue.code === 'required') return t('readiness.requiredDetail');
    if (issue.code === 'category') return t('readiness.categoryDetail');
    if (issue.code === 'check') return t('readiness.checkDetail', { rule: issue.rule_name ?? '' });
    if (issue.code === 'archived_component') return t('readiness.archivedComponentDetail');
    if (issue.code === 'fallback') {
      return t('readiness.fallbackDetail', { locale: issue.fallback_locale ?? '' });
    }
    if (issue.code === 'asset') {
      const isDocument = issue.asset_kind === 'document';
      if (issue.asset_expires === null) {
        return isDocument && issue.asset_required === 1
          ? t('readiness.documentMissingDetail')
          : t('readiness.assetMissingDetail');
      }
      const date = format().date(issue.asset_expires);
      if (issue.asset_status === 'expired') {
        return isDocument
          ? t('readiness.documentExpiredDetail', { date })
          : t('readiness.assetExpiredDetail', { date });
      }
      return isDocument
        ? t('readiness.documentExpiringDetail', { date })
        : t('readiness.assetExpiringDetail', { date });
    }
    if (issue.code === 'rejected' && issue.rejection) {
      const reported = t('readiness.reportedAt', {
        date: format().dateTime(issue.rejection.created_at)
      });
      return `${issue.message ?? ''} · ${reported}`;
    }
    return issue.message ?? '';
  };

  const scopeText = (issue: ReadinessIssue) => {
    const ids = issue.entity_ids;
    if (readiness.variants.length <= 1) return t('readiness.thisRecord');
    if (ids.length === readiness.variants.length) {
      return t('readiness.allVariants', { count: ids.length });
    }
    const names = ids.slice(0, 3).map(nameOf).join(', ');
    return ids.length > 3 ? t('readiness.moreVariants', { names, count: ids.length - 3 }) : names;
  };

  const sourceText = (issue: ReadinessIssue) =>
    issue.code === 'rejected'
      ? t('readiness.sourceFeed')
      : issue.code === 'asset' && issue.asset_kind === 'document'
        ? t('readiness.sourceDocuments')
        : issue.code === 'asset_rule' || issue.code === 'alt_text' || issue.code === 'asset'
          ? t('readiness.sourceAssets')
          : issue.code === 'archived_component'
            ? t('readiness.sourceBundle')
            : issue.code === 'invalid' || issue.code === 'rule_warning' || issue.code === 'check'
              ? t('readiness.sourceRule')
              : t('readiness.sourceRequirement');

  const action = (fix: FixAction) => {
    switch (fix.kind) {
      case 'content':
        return (
          <Link
            key="content"
            to="/$workspace/catalog/$entityTypeId/$entityId"
            params={{ workspace, entityTypeId, entityId: fix.entityId }}
            search={fix.focus}
            className={styles.action}
          >
            {canEdit ? t('readiness.editValue') : t('readiness.showValue')}
          </Link>
        );
      case 'assets':
        return (
          <Link
            key="assets"
            to="/$workspace/catalog/$entityTypeId/$entityId"
            params={{ workspace, entityTypeId, entityId: fix.entityId }}
            search={{ tab: 'assets' }}
            className={styles.action}
          >
            {t('readiness.openAssets')}
          </Link>
        );
      case 'categories':
        return (
          <Link
            key="categories"
            to="/$workspace/catalog/$entityTypeId/$entityId"
            params={{ workspace, entityTypeId, entityId: fix.entityId }}
            search={{ tab: 'classification' }}
            className={styles.action}
          >
            {t('readiness.openCategories')}
          </Link>
        );
      case 'channel':
        return isAdmin ? (
          <Link
            key="channel"
            to="/$workspace/channels"
            params={{ workspace }}
            className={styles.action}
          >
            {t('readiness.openChannel')}
          </Link>
        ) : null;
      case 'rule': {
        const rule = rules.data?.find(({ id }) => id === fix.ruleId);
        return rule ? (
          <Link
            key="rule"
            to="/$workspace/rules/$code/edit"
            params={{ workspace, code: rule.code }}
            className={styles.action}
          >
            {t('readiness.openRule')}
          </Link>
        ) : null;
      }
      case 'dismiss':
        return canEdit ? (
          <Button
            key="dismiss"
            variant="ghost"
            size="sm"
            disabled={dismiss.isPending}
            onClick={() => dismiss.mutate(fix.rejectionId)}
          >
            {t('readiness.dismiss')}
          </Button>
        ) : null;
    }
  };

  const group = (label: string, status: 'blocked' | 'warning', issues: ReadinessIssue[]) =>
    issues.length > 0 && (
      <section className={styles.group} aria-label={label}>
        <h3 className={styles.groupLabel}>
          <span className={styles.dot} data-status={status} aria-hidden="true" />
          {label}
        </h3>
        <ul className={styles.issues}>
          {issues.map(issue => (
            <li
              key={JSON.stringify([
                issue.code,
                issue.attribute_id,
                issue.locale,
                issue.message,
                issue.asset_link_id,
                issue.asset_rule_id,
                issue.asset_role,
                issue.asset_kind,
                issue.asset_expires,
                issue.component_id,
                issue.rule_id,
                issue.rejection?.id
              ])}
              className={styles.issue}
              data-status={status}
            >
              <div className={styles.issueText}>
                <span className={styles.issueTitle}>{issueTitle(issue)}</span>
                <span className={styles.issueDetail}>{issueDetail(issue)}</span>
                <span className={styles.chips}>
                  <span className={styles.chip}>{scopeText(issue)}</span>
                  <span className={styles.chip}>{issue.locale ?? t('readiness.allLocales')}</span>
                  <span className={styles.chip} data-source={issue.code === 'rejected'}>
                    {sourceText(issue)}
                  </span>
                </span>
              </div>
              <div className={styles.actions}>
                {fixesOf(issue, readiness.channel, entityId).map(action)}
              </div>
            </li>
          ))}
        </ul>
      </section>
    );

  return (
    <section aria-label={t('readiness.issues')} className={styles.main}>
      <div>
        <h2 className={styles.title}>{title}</h2>
        <p className={styles.lead}>{lead}</p>
      </div>
      {dismiss.error && <p className={styles.error}>{errorMessage(dismiss.error)}</p>}
      {readiness.included && readiness.issues.length === 0 && (
        <p className={styles.allGood}>{t('readiness.allGood')}</p>
      )}
      {group(t('readiness.blockingGroup'), 'blocked', blocking)}
      {group(t('readiness.warningGroup'), 'warning', warnings)}
      {readiness.included && readiness.passed > 0 && (
        <p className={styles.muted}>{t('readiness.passed', { count: readiness.passed })}</p>
      )}
      <GdsnStatus entityId={entityId} channel={readiness.channel} nameOf={nameOf} />
      <AmazonStatus entityId={entityId} channel={readiness.channel} nameOf={nameOf} />
      <MerchantStatus entityId={entityId} channel={readiness.channel} nameOf={nameOf} />
    </section>
  );
};

const Receives = ({
  readiness,
  channel,
  channelLabel,
  entityId,
  items,
  definition,
  attributes
}: {
  readiness: ChannelReadiness;
  channel: Channel | undefined;
  channelLabel: string;
  entityId: string;
  items: readonly EntityTreeItem[];
  definition: VariantDefinition | undefined;
  attributes: readonly Attribute[];
}) => {
  const workspace = useWorkspaceId();
  const variants = readiness.variants;
  const [variant, setVariant] = useState(
    () =>
      variants.find(item => item.status === 'blocked')?.entity_id ?? variants[0]?.entity_id ?? ''
  );
  const locales = readiness.locales.map(item => item.locale);
  const localeNames = useQuery(localesQuery(workspace));
  const localeLabel = (code: string) =>
    localeNames.data?.find(item => item.code === code)?.label ?? code;
  const [locale, setLocale] = useState(
    () => readiness.locales.find(item => item.status === 'blocked')?.locale ?? locales[0] ?? ''
  );
  const preview = useQuery({
    ...readinessPreviewQuery(workspace, entityId, readiness.channel, locale, variant),
    enabled: readiness.included && variant !== ''
  });
  const assets = useQuery({
    ...assetPreviewQuery(workspace, variant, readiness.channel, locale),
    enabled: readiness.included && variant !== '' && locale !== ''
  });
  const image = assets.data?.items.find(item => item.delivered && item.asset.kind === 'image');

  const nameOf = (id: string) => {
    const item = items.find(candidate => candidate.id === id);
    if (!item) return id;
    return item.level === 0 ? (item.title ?? id) : variantLabel(item, items, attributes);
  };
  const fieldOf = (attributeId: string) =>
    channel?.attribute_mappings.find(mapping => mapping.attribute_id === attributeId)
      ?.target_field ?? attributeId;
  const labelOfField = (field: string) => {
    const mapping = channel?.attribute_mappings.find(item => item.target_field === field);
    return attributes.find(attribute => attribute.id === (mapping?.attribute_id ?? field))?.label;
  };

  // Blocking issues of the record shown, by the field of the channel they are about
  const applies = (issue: ReadinessIssue) =>
    issue.severity === 'blocking' &&
    issue.entity_ids.includes(variant) &&
    (issue.locale === null || issue.locale === locale);
  const flagged = new Set(
    readiness.issues
      .filter(applies)
      .flatMap(issue => [
        ...(issue.attribute_id === null ? [] : [fieldOf(issue.attribute_id)]),
        ...(issue.rejection?.field ? [issue.rejection.field] : [])
      ])
  );
  const missing = readiness.issues
    .filter(issue => applies(issue) && issue.code === 'required' && issue.attribute_id !== null)
    .map(issue => fieldOf(issue.attribute_id!));
  const entries = Object.entries(preview.data?.values ?? {});

  const matrix = useMemo(
    () =>
      readiness.level === 2 && definition
        ? buildMatrix(definition, attributes, items as EntityTreeItem[])
        : null,
    [readiness.level, definition, attributes, items]
  );
  const statusOf = (id: string) => variants.find(item => item.entity_id === id)?.status;
  const counts = {
    ready: variants.filter(item => item.status === 'ready').length,
    warning: variants.filter(item => item.status === 'warning').length,
    blocked: variants.filter(item => item.status === 'blocked').length
  };

  return (
    <aside aria-label={t('readiness.receives', { channel: channelLabel })} className={styles.aside}>
      <div>
        <h2 className={styles.title}>{t('readiness.receives', { channel: channelLabel })}</h2>
        <p className={styles.lead}>{t('readiness.previewLead')}</p>
      </div>
      {readiness.included && (
        <>
          <div className={styles.pickers}>
            {variants.length > 1 && (
              <Select
                items={variants.map(item => ({
                  value: item.entity_id,
                  label: nameOf(item.entity_id)
                }))}
                value={variant}
                onValueChange={value => setVariant(String(value))}
              >
                <SelectTrigger aria-label={t('readiness.record')} label={t('readiness.record')} />
                <SelectContent>
                  {variants.map(item => (
                    <SelectItem key={item.entity_id} value={item.entity_id}>
                      {nameOf(item.entity_id)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {locales.length > 1 && (
              <Select
                items={locales.map(code => ({ value: code, label: localeLabel(code) }))}
                value={locale}
                onValueChange={value => setLocale(String(value))}
              >
                <SelectTrigger aria-label={t('common.locale')} label={t('common.locale')} />
                <SelectContent>
                  {locales.map(code => (
                    <SelectItem key={code} value={code}>
                      {localeLabel(code)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          {preview.error && <p className={styles.error}>{errorMessage(preview.error)}</p>}
          <div className={styles.payload}>
            {image && (
              <div className={styles.image}>
                <Preview asset={image.asset} size="card" />
              </div>
            )}
            {entries.length === 0 && missing.length === 0 && preview.data ? (
              <p className={styles.muted}>{t('readiness.nothingSent')}</p>
            ) : (
              <dl className={styles.fields}>
                {entries.map(([field, value]) => (
                  <div key={field} className={styles.field}>
                    <dt title={labelOfField(field)}>{labelOfField(field) ?? field}</dt>
                    <dd data-flagged={flagged.has(field)}>{formatValue(value)}</dd>
                  </div>
                ))}
                {missing
                  .filter(field => !entries.some(([key]) => key === field))
                  .map(field => (
                    <div key={field} className={styles.field}>
                      <dt>{labelOfField(field) ?? field}</dt>
                      <dd data-flagged="true">{t('readiness.missingValue')}</dd>
                    </div>
                  ))}
              </dl>
            )}
          </div>
        </>
      )}

      {variants.length > 1 && (
        <section className={styles.variants} aria-label={t('readiness.recordsSent')}>
          <h3 className={styles.groupLabel}>
            {t('readiness.recordsSent')} ·{' '}
            {t('readiness.variantCounts', {
              ready: counts.ready,
              warning: counts.warning,
              blocked: counts.blocked
            })}
          </h3>
          {matrix ? (
            <table className={styles.grid}>
              <thead>
                <tr>
                  <td />
                  {matrix.columns.map(column => (
                    <th key={column.code} scope="col">
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.rows.map(row => (
                  <tr key={row.option.code}>
                    <th scope="row">{row.option.label}</th>
                    {row.cells.map(cell => {
                      const status = cell.kind === 'exists' ? statusOf(cell.id) : undefined;
                      const label = `${row.option.label} · ${
                        matrix.columns.find(column => column.code === cell.column)?.label ?? ''
                      }: ${status ? statusLabel(status) : t('readiness.legendMissing')}`;
                      return (
                        <td key={cell.column}>
                          {cell.kind === 'exists' && status ? (
                            <button
                              type="button"
                              className={styles.cell}
                              data-status={status}
                              aria-pressed={cell.id === variant}
                              aria-label={label}
                              title={label}
                              onClick={() => setVariant(cell.id)}
                            />
                          ) : (
                            <span
                              className={styles.cell}
                              data-status="missing"
                              role="img"
                              aria-label={label}
                              title={label}
                            />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <ul className={styles.variantList}>
              {variants.map(item => (
                <li key={item.entity_id}>
                  <button
                    type="button"
                    className={styles.variantRow}
                    aria-pressed={item.entity_id === variant}
                    onClick={() => setVariant(item.entity_id)}
                  >
                    <span className={styles.cell} data-status={item.status} aria-hidden="true" />
                    <span className={styles.variantName}>{nameOf(item.entity_id)}</span>
                    <span className={styles.muted}>{statusLabel(item.status)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {matrix && (
            <span className={styles.legend}>
              <span>
                <span className={styles.cell} data-status="ready" aria-hidden="true" />{' '}
                {t('readiness.legendReady')}
              </span>
              <span>
                <span className={styles.cell} data-status="warning" aria-hidden="true" />{' '}
                {t('readiness.legendWarning')}
              </span>
              <span>
                <span className={styles.cell} data-status="blocked" aria-hidden="true" />{' '}
                {t('readiness.legendBlocked')}
              </span>
              <span>
                <span className={styles.cell} data-status="missing" aria-hidden="true" />{' '}
                {t('readiness.legendMissing')}
              </span>
            </span>
          )}
        </section>
      )}
    </aside>
  );
};

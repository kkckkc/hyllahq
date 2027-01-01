import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { sendsAssets } from '@hyllahq/api-types/deliveriesContract';
import { hasSetAttributes } from '@hyllahq/api-types/formatAttributes';
import { SegmentedControl } from '@hyllahq/components/SegmentedControl';
import { useState } from 'react';
import { channelAssetsQuery } from '../assets/channelAssetQueries';
import overview from '../channels/ChannelOverview.module.css';
import {
  columnRow,
  type ExportField,
  fieldsOfColumn,
  templateOf
} from '../channels/deliveryTemplateDraft';
import { FastPathFields } from '../channels/FastPathFields';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ColumnActions } from './ColumnActions';
import { ColumnsTable } from './ColumnsTable';
import { MissingAttributes } from './MissingAttributes';
import styles from './Targets.module.css';
import { useFormatLayout } from './useFormatLayout';
import type { TargetDraft } from './useTargetDraft';

/** What a delivery looks like, and what is sent between deliveries. */
export const FileFields = ({
  draft,
  fields
}: {
  draft: TargetDraft;
  /** What the channel has to send; undefined until that is known */
  fields: ExportField[] | undefined;
}) => {
  const { channel, format, rules, columns, setColumns } = draft;
  // The columns that were chosen, so that a look at the other layout does not lose them
  const [kept, setKept] = useState(columns);
  const workspace = useWorkspaceId();
  const isSet = hasSetAttributes(format);
  const layout = useFormatLayout(draft, fields);
  // The attributes of a format with names of its own are shown whether they were chosen or not
  const rows = isSet ? (layout?.rows ?? null) : columns;
  // Only files hold more of a link than its id
  const read = columns && new Set(templateOf(columns).flatMap(fieldsOfColumn));
  const isFile = format === 'json' || format === 'csv';
  const listsAssets = sendsAssets({
    format,
    assets: draft.assets,
    output_template: columns && templateOf(columns)
  });
  const refersToAssets =
    isFile &&
    (fields ?? []).some(
      ({ key, linksTo }) => linksTo === 'asset' && (read === null || read.has(key))
    );
  const assets = useQuery({ ...channelAssetsQuery(workspace, channel.code), enabled: isFile });
  const linksNothing =
    assets.data && (!assets.data.public_images || assets.data.renditions.length === 0);
  const hasLayout = format !== 'amazon_listings';
  if (!hasLayout && !draft.canFastPath) return null;
  return (
    <section
      className={overview.panel}
      {...(hasLayout
        ? { 'aria-labelledby': 'target-file' }
        : { 'aria-label': t('channels.fastPath') })}
    >
      {hasLayout && (
        <div className={overview.blockHead}>
          <h2 id="target-file" tabIndex={-1}>
            {t('channels.deliveryLayout')}
          </h2>
          <div className={styles.columnHead}>
            {!isSet && (
              <SegmentedControl
                label={t('channels.deliveryLayout')}
                options={[
                  { value: 'automatic', label: t('targets.layoutAutomatic') },
                  { value: 'manual', label: t('targets.layoutManual') }
                ]}
                value={columns === null ? 'automatic' : 'manual'}
                onValueChange={layout => {
                  if (layout === 'manual') {
                    setColumns(columns ?? kept ?? [columnRow({ name: 'id', type: 'entity_id' })]);
                  } else if (columns !== null) {
                    setKept(columns);
                    setColumns(null);
                  }
                }}
              />
            )}
            {rows !== null && (
              <ColumnActions rows={rows} fields={fields} format={format} onChange={setColumns} />
            )}
          </div>
        </div>
      )}
      {layout !== null && <MissingAttributes layout={layout} channel={channel} />}
      {hasLayout && !isSet && columns === null && (
        <p className={styles.muted}>{t('targets.wholeExport')}</p>
      )}
      {isFile && columns === null && (
        <div className={styles.group}>
          <div className={styles.assetsChoice}>
            <span>{t('targets.assets')}</span>
            <SegmentedControl
              label={t('targets.assets')}
              options={[
                { value: 'none', label: t('targets.assetsNone') },
                { value: 'links', label: t('targets.assetsLinks') }
              ]}
              value={draft.assets}
              onValueChange={draft.setAssets}
            />
          </div>
          {draft.assets === 'links' && (
            <span className={styles.muted}>
              {t(format === 'csv' ? 'targets.assetsInCsv' : 'targets.assetsInJson')}
            </span>
          )}
        </div>
      )}
      {hasLayout && rows !== null && (
        <ColumnsTable
          rows={rows}
          rules={rules}
          fields={fields}
          layout={layout}
          channel={channel}
          locale={draft.locale}
          renditions={(isFile && assets.data?.renditions) || []}
          onChange={setColumns}
        />
      )}
      {(refersToAssets || listsAssets) && linksNothing && (
        <p className={styles.muted}>
          {t(listsAssets ? 'targets.listedWithoutUrl' : 'targets.assetsWithoutUrl')}{' '}
          <Link
            to="/$workspace/channels/$channel"
            params={{ workspace, channel: channel.code }}
            search={{ tab: 'products' }}
          >
            {t('targets.showImageSettings')}
          </Link>
        </p>
      )}
      {draft.canFastPath && (
        <FastPathFields
          channel={channel}
          only={draft.offerFields}
          value={draft.fastPath}
          onChange={draft.setFastPath}
        />
      )}
    </section>
  );
};

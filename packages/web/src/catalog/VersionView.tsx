import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type {
  HistoryChange,
  HistoryStateItem,
  HistoryVersion
} from '@hyllahq/api-types/historyContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { attributeGroupsQuery, errorMessage } from '../attributes/attributeQueries';
import { useRecordNames } from '../attributeTypes/useRecordNames';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { groupAttributes } from './entityValueGroups';
import { HISTORY_GROUPS } from './ChangeGroups';
import { attributeIdOf, describeStateItem, type Names, referencedRecords } from './historyChanges';
import styles from './HistoryPanel.module.css';
import { historyStateQuery } from './historyQueries';
import { relativeTime } from './relativeTime';
import viewStyles from './VersionView.module.css';

/** The fields that mean something to a reader; the rest are ids of how the record is built. */
const SHOWN_FIELDS = ['status', 'family_id', 'parent_id'];

type Section = { key: string; title: string; items: HistoryStateItem[] };

/** The values by attribute group; those of attributes no longer in use come last. */
const valueSections = (
  values: HistoryStateItem[],
  attributes: Attribute[],
  groups: Parameters<typeof groupAttributes>[2],
  groupOrder: readonly string[]
): Section[] => {
  const byAttribute = Map.groupBy(values, item => attributeIdOf(item.target_key));
  const sections = groupAttributes([...byAttribute.keys()], attributes, groups, groupOrder).map(
    section => ({
      key: `values:${section.id}`,
      title: section.label,
      items: section.attributes.flatMap(attribute => byAttribute.get(attribute.id) ?? [])
    })
  );
  const active = new Set(attributes.filter(item => !item.archived).map(item => item.id));
  const retired = values.filter(item => !active.has(attributeIdOf(item.target_key)));
  return [
    ...sections,
    { key: 'values:retired', title: t('catalog.retiredAttributes'), items: retired }
  ];
};

/** A record as it was in one version, to read only: what was set on the record itself. */
export const VersionView = ({
  entityId,
  sequence,
  names,
  attributes,
  groupOrder,
  whoOf,
  canRestore,
  onRestore,
  onBack
}: {
  entityId: string;
  sequence: number;
  names: Names;
  attributes: Attribute[];
  /** The ids of the groups of the record's family, in the order they are shown */
  groupOrder: readonly string[];
  whoOf: (version: HistoryVersion) => string;
  canRestore: boolean;
  onRestore: () => void;
  onBack: () => void;
}) => {
  const workspace = useWorkspaceId();
  const state = useQuery(historyStateQuery(workspace, entityId, sequence));
  const groups = useQuery(attributeGroupsQuery(workspace));
  const items = (state.data?.items ?? []).filter(
    item => item.kind !== 'field' || SHOWN_FIELDS.includes(item.target_key)
  );
  const asChanges: HistoryChange[] = items.map(({ value, ...item }) => ({
    ...item,
    old_value: null,
    new_value: value
  }));
  const referenced = referencedRecords(asChanges, id =>
    attributes.find(attribute => attribute.id === id)
  );
  const parent = items.find(item => item.kind === 'field' && item.target_key === 'parent_id');
  const resolve = useRecordNames(workspace, {
    ...referenced,
    entity: [...referenced.entity, ...(parent ? [String(parent.value)] : [])]
  });

  const sections = HISTORY_GROUPS.flatMap((group): Section[] => {
    const held = items.filter(item => group.kinds.includes(item.kind));
    return group.key === 'values'
      ? valueSections(held, attributes, groups.data ?? [], groupOrder)
      : [{ key: group.key, title: group.title(), items: held }];
  }).filter(section => section.items.length > 0);

  const version = state.data?.version;
  return (
    <section className={viewStyles.view} aria-label={t('catalog.version', { sequence })}>
      <div className={styles.detailHead}>
        <Button variant="ghost" tone="neutral" onClick={onBack}>
          {t('catalog.backToHistory')}
        </Button>
        <div className={styles.detailTitles}>
          <h2 className={styles.detailTitle}>{t('catalog.version', { sequence })}</h2>
          {version && (
            <span className={styles.muted}>
              {whoOf(version)} · {relativeTime(version.created_at)}
            </span>
          )}
        </div>
        <span className={styles.tag}>{t('catalog.readOnly')}</span>
        {canRestore && version?.restorable && (
          <Button onClick={onRestore}>{t('catalog.restoreThisVersion')}</Button>
        )}
      </div>
      {state.error && <p role="alert">{errorMessage(state.error)}</p>}
      {state.data && (
        <>
          <p className={viewStyles.note}>
            {t('catalog.versionReadOnlyNote')}
            {!state.data.complete && <> {t('catalog.versionIncomplete')}</>}
          </p>
          {sections.length === 0 && <p className={styles.nothing}>{t('catalog.nothingWasSet')}</p>}
          {sections.map(section => (
            <section key={section.key} className={styles.group} aria-label={section.title}>
              <div className={styles.groupHead}>
                <h3 className={styles.groupTitle}>{section.title}</h3>
              </div>
              <dl className={viewStyles.items}>
                {section.items.map(item => {
                  const { label, text } = describeStateItem(item, { ...names, resolve });
                  return (
                    <div key={`${item.kind}:${item.target_key}`} className={viewStyles.item}>
                      <dt>{label}</dt>
                      <dd>{text}</dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          ))}
        </>
      )}
    </section>
  );
};

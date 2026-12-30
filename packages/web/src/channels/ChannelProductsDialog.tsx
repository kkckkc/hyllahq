import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import type { CategoryTree } from '@hyllahq/api-types/categoriesContract';
import {
  CHANNEL_TREE_ROLES,
  type Channel,
  type ChannelTreeRole
} from '@hyllahq/api-types/channelsContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { attributesQuery } from '../attributes/attributeQueries';
import { catalogCriteriaOf, draftsOf } from '../catalogs/catalogDraft';
import { isFinished } from '../categories/ruleDraft';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelCatalogField } from './ChannelCatalogField';
import { type ChannelConditionsDraft, ChannelConditionsField } from './ChannelConditions';
import {
  describeLevel,
  eligibleTrees,
  levelChoices,
  nextTreeLink,
  TREE_ROLE_LABELS
} from './channelDraft';
import { ChannelSettingsDialog } from './ChannelSettingsDialog';
import styles from './ChannelsPage.module.css';
import { useSaveChannel } from './useSaveChannel';

/** Which records a channel sends, at which variant level, and how it categorizes them. */
export const ChannelProductsDialog = ({
  channel,
  catalogs,
  trees,
  onClose
}: {
  channel: Channel;
  catalogs: Catalog[];
  trees: CategoryTree[];
  onClose: () => void;
}) => {
  const attributes = useQuery(attributesQuery(useWorkspaceId()));
  const [catalogCode, setCatalogCode] = useState(channel.catalog_code ?? '');
  const catalog = catalogs.find(candidate => candidate.code === catalogCode);
  // Null until they are edited, so that saving something else leaves the conditions alone
  const [changedConditions, setConditions] = useState<ChannelConditionsDraft | null>(null);
  const [savedConditions] = useState<ChannelConditionsDraft>(() => ({
    narrowed: Boolean(channel.criteria),
    drafts: channel.criteria ? draftsOf(channel.criteria) : null
  }));
  const conditions = changedConditions ?? savedConditions;
  const [level, setLevel] = useState(channel.syndication_level ?? 0);
  // Rows get an id so that React can tell them apart while they are edited
  const [rows, setRows] = useState(() =>
    channel.category_trees.map(link => ({ ...link, id: crypto.randomUUID() }))
  );
  const [requiresCategory, setRequiresCategory] = useState(channel.requires_category);
  const levelLabelId = useId();
  const requiresHintId = useId();
  const save = useSaveChannel(channel.code, onClose);

  const links = rows.map(({ tree_code, role }) => ({ tree_code, role }));
  const criteria = conditions.narrowed
    ? catalogCriteriaOf(conditions.drafts ?? [], attributes.data ?? [])
    : null;
  // Leaving out an unfinished condition would send more than was meant
  const conditionsReady =
    changedConditions === null ||
    criteria === null ||
    (criteria.length > 0 &&
      (conditions.drafts ?? []).every(draft => isFinished(draft, attributes.data ?? [])));
  const available = eligibleTrees(trees, catalogCode === '' ? null : catalogCode);
  const nextLink = nextTreeLink(
    links,
    available.map(tree => tree.code)
  );
  const changeRow = (id: string, change: Partial<(typeof links)[number]>) =>
    setRows(rows.map(row => (row.id === id ? { ...row, ...change } : row)));

  return (
    <ChannelSettingsDialog
      title={t('common.products')}
      description={t('channels.productsText')}
      error={save.error ?? attributes.error}
      // Conditions are judged by the types of their attributes
      disabled={save.isPending || !attributes.data || !conditionsReady}
      onSubmit={() =>
        save.mutate({
          catalog_code: catalogCode === '' ? null : catalogCode,
          ...(changedConditions && { criteria }),
          syndication_level: level === 0 ? null : level,
          category_trees: links,
          requires_category: requiresCategory
        })
      }
      onClose={onClose}
    >
      <ChannelCatalogField value={catalogCode} catalogs={catalogs} onChange={setCatalogCode} />
      <ChannelConditionsField value={conditions} catalog={catalog} onChange={setConditions} />
      <Field>
        <FieldLabel id={levelLabelId}>{t('channels.sentAsLevel')}</FieldLabel>
        <select
          aria-labelledby={levelLabelId}
          className={styles.select}
          value={level}
          onChange={event => setLevel(Number(event.target.value))}
        >
          {levelChoices(channel.syndication_level).map(choice => (
            <option key={choice} value={choice}>
              {describeLevel(choice)}
            </option>
          ))}
        </select>
        <FieldDescription>{t('channels.sentAsLevelHint')}</FieldDescription>
      </Field>
      <Fieldset>
        <FieldsetLegend>{t('common.categoryTrees')}</FieldsetLegend>
        <div className={styles.links}>
          {rows.length === 0 && (
            <span className={styles.muted}>{t('channels.noCategoryTrees')}</span>
          )}
          {rows.map(link => (
            <div key={link.id} className={styles.link}>
              <select
                aria-label={t('common.categoryTree')}
                className={styles.select}
                value={link.tree_code}
                onChange={event => changeRow(link.id, { tree_code: event.target.value })}
              >
                {[
                  ...available,
                  ...trees.filter(tree => tree.code === link.tree_code && !available.includes(tree))
                ].map(tree => (
                  <option key={tree.code} value={tree.code}>
                    {tree.label}
                  </option>
                ))}
              </select>
              <select
                aria-label={t('common.role')}
                className={styles.select}
                value={link.role}
                onChange={event =>
                  changeRow(link.id, { role: event.target.value as ChannelTreeRole })
                }
              >
                {CHANNEL_TREE_ROLES.map(role => (
                  <option key={role} value={role}>
                    {TREE_ROLE_LABELS[role]}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="ghost"
                tone="neutral"
                size="sm"
                onClick={() => setRows(rows.filter(row => row.id !== link.id))}
              >
                {t('common.remove')}
              </Button>
            </div>
          ))}
          <div>
            <Button
              type="button"
              variant="ghost"
              tone="neutral"
              size="sm"
              disabled={nextLink === null}
              onClick={() =>
                nextLink && setRows([...rows, { ...nextLink, id: crypto.randomUUID() }])
              }
            >
              {t('channels.addCategoryTree')}
            </Button>
          </div>
          <label className={styles.inline}>
            <input
              type="checkbox"
              aria-describedby={requiresHintId}
              checked={requiresCategory}
              onChange={event => setRequiresCategory(event.target.checked)}
            />
            {t('channels.requiresCategory')}
          </label>
          <span id={requiresHintId} className={styles.muted}>
            {t('channels.requiresCategoryHint')}
          </span>
        </div>
      </Fieldset>
    </ChannelSettingsDialog>
  );
};

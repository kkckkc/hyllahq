import { Button } from '@hyllahq/components/Button';
import { PlusIcon } from '@hyllahq/components/icons';
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuTrigger
} from '@hyllahq/components/Menu';
import { useQuery } from '@tanstack/react-query';
import { useId, useRef } from 'react';
import { flushSync } from 'react-dom';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { facetAttributesOf } from '../catalog/FacetPanel';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { channelsQuery } from '../channels/channelQueries';
import { entityTypesQuery, familiesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  canAdd,
  canMatchAll,
  finishedRows,
  MAX_RULE_ROWS,
  mergeCriteria,
  nextKey,
  type RowKind,
  type RuleDraft,
  withCriteria,
  withEntityType,
  withoutRow,
  withRow
} from './ruleDraft';
import styles from './RuleEditor.module.css';
import type { RuleExceptions } from './categoryQueries';
import { RuleRow, rowLabel } from './RuleRow';
import { useRulePreview } from './useRulePreview';

/** How many of the matches are listed below the rules. */
const SHOWN_MATCHES = 10;

/** The rule in words, how many records match, and some of them. */
const Preview = ({
  preview,
  words
}: Pick<ReturnType<typeof useRulePreview>, 'preview' | 'words'>) => {
  const shown = preview.data?.sample.slice(0, SHOWN_MATCHES) ?? [];
  return (
    <>
      <p className={styles.muted}>{words.join(' · ')}</p>
      {preview.data && (
        <p className={styles.muted} role="status">
          {t('categories.ruleMatches', { count: preview.data.total })}
        </p>
      )}
      {preview.data && shown.length > 0 && (
        <>
          <p className={styles.muted}>{t('categories.ruleMatchesSample')}</p>
          <ul className={styles.sample}>
            {shown.map(item => (
              <li key={item.id}>
                {item.title ?? item.id} <span className={styles.muted}>{item.family_label}</span>
              </li>
            ))}
          </ul>
          {preview.data.total > shown.length && (
            <p className={styles.muted}>
              {t('categories.ruleMoreMatches', { count: preview.data.total - shown.length })}
            </p>
          )}
        </>
      )}
      {preview.error && <p role="alert">{errorMessage(preview.error)}</p>}
    </>
  );
};

/** The rule of a smart category: what it includes, a row per rule, and a menu to add one. */
export const RuleEditor = ({
  draft,
  exceptions,
  onChange,
  showPreview = true
}: {
  draft: RuleDraft;
  /** The exceptions that a preview shown by the caller counts, so that both ask for the same */
  exceptions?: RuleExceptions;
  onChange: (draft: RuleDraft) => void;
  /** Whether the words and matches are shown below the rules, rather than where the caller shows them */
  showPreview?: boolean;
}) => {
  const workspace = useWorkspaceId();
  const hintId = useId();
  const list = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const added = useRef<number | null>(null);
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const families =
    useQuery({
      ...familiesQuery(workspace, draft.entityTypeId),
      enabled: draft.entityTypeId !== ''
    }).data ?? [];
  const attributes = useQuery(attributesQuery(workspace)).data ?? [];
  const catalogs = useQuery(catalogsQuery(workspace)).data ?? [];
  const channels = useQuery(channelsQuery(workspace)).data ?? [];
  const locales = useQuery(localesQuery(workspace)).data ?? [];
  const { preview, words, counts } = useRulePreview(draft, exceptions);

  const type = types.find(candidate => candidate.id === draft.entityTypeId);
  const variants = draft.appliesTo === 'variants';
  const all = draft.match === 'all';
  const finished = finishedRows(draft);
  // The families asked for only narrow the attributes when every rule must match
  const familyIds = all ? finished.flatMap(one => one.criterion.family_ids ?? []) : [];
  const offered = (type ? facetAttributesOf(attributes, type, families, familyIds) : []).filter(
    attribute => canAdd(draft, 'attribute', attribute.id)
  );
  const available: Partial<Record<RowKind, boolean>> = {
    families: families.length > 1,
    catalog: catalogs.length > 0,
    channel: channels.length > 0,
    completeness: channels.length > 0,
    outdated: locales.length > 0,
    signal: channels.length > 0
  };
  const offer = <K extends RowKind>(...kinds: K[]) =>
    kinds.filter(kind => (available[kind] ?? true) && canAdd(draft, kind));
  const product = offer('status', 'families', 'catalog', 'text', 'channel');
  const readiness = offer('completeness', 'outdated', 'signal');

  const add = (kind: RowKind, attributeId?: string) => {
    added.current = nextKey(draft);
    onChange(withRow(draft, kind, attributeId));
  };
  /** Where focus goes when the menu closes: into the row it added, or back to its button. */
  const focusAfterMenu = () => {
    const key = added.current;
    added.current = null;
    const row = list.current?.querySelector<HTMLElement>(`[data-row="${key}"]`);
    return (
      row?.querySelector<HTMLElement>('[data-controls] :is(select, input, button)') ?? row ?? true
    );
  };

  return (
    <>
      <div className={styles.sentence}>
        <span>{t('categories.ruleInclude')}</span>
        <select
          aria-label={t('categories.ruleRecordType')}
          value={draft.entityTypeId}
          onChange={event => onChange(withEntityType(draft, event.target.value))}
        >
          {types
            // A type that can no longer be categorised still shows in the rule that holds it
            .filter(one => one.can_be_categorized || one.id === draft.entityTypeId)
            .map(one => (
              <option key={one.id} value={one.id}>
                {one.label}
              </option>
            ))}
        </select>
        <select
          aria-label={t('categories.ruleLevel')}
          value={draft.appliesTo}
          onChange={event =>
            onChange({ ...draft, appliesTo: event.target.value as RuleDraft['appliesTo'] })
          }
        >
          <option value="records">{t('categories.ruleLevelRecords')}</option>
          <option value="variants">{t('categories.ruleLevelVariants')}</option>
        </select>
        <span>{t('categories.ruleThatMatch')}</span>
        <select
          aria-label={t('categories.ruleMatch')}
          aria-describedby={canMatchAll(draft) ? undefined : hintId}
          value={draft.match}
          onChange={event =>
            onChange({ ...draft, match: event.target.value as RuleDraft['match'] })
          }
        >
          <option value="all" disabled={!canMatchAll(draft)}>
            {t('categories.ruleMatchAll')}
          </option>
          <option value="any">{t('categories.ruleMatchAny')}</option>
        </select>
        <span>{t('categories.ruleOfThese')}</span>
      </div>
      {variants && <p className={styles.muted}>{t('categories.ruleVariantsHint')}</p>}
      {!canMatchAll(draft) && (
        <p id={hintId} className={styles.muted}>
          {t('categories.ruleOnlyAny')}
        </p>
      )}

      <div ref={list} className={styles.rows}>
        {draft.rows.map((row, index) => {
          const count = counts.get(row.key);
          const others = finished.filter(one => one.row.key !== row.key);
          return (
            <RuleRow
              key={row.key}
              row={row}
              number={index + 1}
              count={count === undefined ? undefined : t('categories.ruleAlone', { count })}
              entityTypeId={draft.entityTypeId}
              families={families}
              attribute={attributes.find(attribute => attribute.id === row.attributeId)}
              // Values are found on records, which need not match what is asked of their variants
              facetFilter={all && !variants ? mergeCriteria(others.map(one => one.criterion)) : {}}
              countValues={!variants}
              onChange={change => onChange(withCriteria(draft, row.key, change))}
              onRemove={() => {
                // At the most rows the button is disabled until this one is gone
                flushSync(() => onChange(withoutRow(draft, row.key)));
                addButton.current?.focus();
              }}
            />
          );
        })}
        {draft.rows.length === 0 && <p className={styles.muted}>{t('categories.ruleNone')}</p>}
      </div>

      <Menu>
        <MenuTrigger
          ref={addButton}
          render={<Button type="button" variant="outline" tone="neutral" size="sm" />}
          className={styles.add}
          disabled={draft.rows.length >= MAX_RULE_ROWS}
        >
          <PlusIcon />
          {t('categories.ruleAdd')}
        </MenuTrigger>
        <MenuContent finalFocus={focusAfterMenu}>
          {product.length > 0 && (
            <MenuGroup>
              <MenuGroupLabel>{t('categories.ruleGroupProduct')}</MenuGroupLabel>
              {product.map(kind => (
                <MenuItem key={kind} onClick={() => add(kind)}>
                  {rowLabel(kind)}
                </MenuItem>
              ))}
            </MenuGroup>
          )}
          {offered.length > 0 && (
            <MenuGroup>
              <MenuGroupLabel>{t('categories.ruleGroupAttributes')}</MenuGroupLabel>
              {offered.map(attribute => (
                <MenuItem key={attribute.id} onClick={() => add('attribute', attribute.id)}>
                  {attribute.label}
                </MenuItem>
              ))}
            </MenuGroup>
          )}
          {readiness.length > 0 && (
            <MenuGroup>
              <MenuGroupLabel>{t('categories.ruleGroupReadiness')}</MenuGroupLabel>
              {readiness.map(kind => (
                <MenuItem key={kind} onClick={() => add(kind)}>
                  {rowLabel(kind)}
                </MenuItem>
              ))}
            </MenuGroup>
          )}
        </MenuContent>
      </Menu>
      {showPreview && <Preview preview={preview} words={words} />}
    </>
  );
};

import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import type { VariantDefinition } from '@hyllahq/api-types/variantDefinitionsContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import { Button } from '@hyllahq/components/Button';
import { Switch } from '@hyllahq/components/Switch';
import { useQueries } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type CSSProperties, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { referencedIds } from '../attributeTypes/formatStoredValue';
import { useRecordNames } from '../attributeTypes/useRecordNames';
import { format, t } from '../i18n/i18n';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { type ContentScope, placeParts, scopeName } from './contentScope';
import { entityValuesQuery } from './entityDetailQueries';
import {
  buildInheritance,
  type InheritanceCell,
  type InheritanceRow,
  type InheritanceState,
  type LevelValue,
  resetObstacle
} from './inheritance';
import styles from './InheritancePanel.module.css';
import { displayValue } from './levelAttributes';
import { type CellEdit, changeFromDraft, editKey, valueCell } from './valueDraft';
import { sourceLabel } from './valueProvenance';
import { ancestorsOf, levelNameOf } from './variantTree';
import { treeLabel } from './VariantTreeLinks';

const STATES: Record<InheritanceState, { mark: string; label: () => string }> = {
  set: { mark: '●', label: () => t('catalog.stateSet') },
  inherited: { mark: '↓', label: () => t('catalog.stateInherited') },
  override: { mark: '◆', label: () => t('catalog.stateOverride') },
  missing: { mark: '!', label: () => t('catalog.stateMissing') },
  not_allowed: { mark: '×', label: () => t('catalog.stateNotAllowed') },
  empty: { mark: '—', label: () => t('common.noValue') }
};

const Mark = ({ state }: { state: InheritanceState }) => (
  <span className={styles.mark} data-state={state} aria-hidden="true">
    {STATES[state].mark}
  </span>
);

/**
 * How each attribute of a variant resolves at every level from the root down to it, and for the
 * selected one why, with what can be done about an override or a gap.
 */
export const InheritancePanel = ({
  entityTypeId,
  entityId,
  items,
  definition,
  attributes,
  allAttributes,
  required,
  locale,
  scope,
  catalogs,
  channels,
  pending,
  unsaved,
  canEdit,
  canReview,
  reviewing,
  onReset,
  onKeep,
  onReview
}: {
  entityTypeId: string;
  entityId: string;
  items: readonly EntityTreeItem[];
  definition: VariantDefinition;
  /** The attributes of the family the user can read, in the order to list them */
  attributes: readonly Attribute[];
  /** To name the levels and records by their axes */
  allAttributes: readonly Attribute[];
  /** The attributes a value is required for and missing */
  required: ReadonlySet<string>;
  locale: string;
  scope: ContentScope;
  catalogs: readonly { code: string; label: string }[];
  channels: readonly { code: string; label: string }[];
  /** The unsaved edits of the record, by `editKey` */
  pending: Readonly<Record<string, CellEdit>>;
  /** Whether opening another record would lose changes that are not saved */
  unsaved: boolean;
  canEdit: (attribute: Attribute) => boolean;
  /** Drops the record's own value once the record is saved */
  onReset: (attribute: Attribute) => void;
  /** Takes back a reset that is not saved */
  onKeep: (attribute: Attribute) => void;
  /** Whether the user may confirm the override, wherever it is set and whoever set it */
  canReview: (attribute: Attribute, value: LevelValue) => boolean;
  /** Whether a confirmation is being saved */
  reviewing: boolean;
  /** Confirms the override, or takes that back; saved at once */
  onReview: (value: LevelValue, reviewed: boolean) => void;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [onlyNotable, setOnlyNotable] = useState(false);
  const [showReviewed, setShowReviewed] = useState(false);
  const [leaveTo, setLeaveTo] = useState<{ id: string; attribute: string } | null>(null);

  const path = [
    ...ancestorsOf(items, entityId).reverse(),
    ...items.filter(item => item.id === entityId)
  ];
  const results = useQueries({
    queries: path.map(item => entityValuesQuery(workspace, item.id, locale, scope))
  });
  const values = results.flatMap(result => (result.data ? [result.data] : []));
  const referenced = values.flat().map(value =>
    referencedIds(
      value.value,
      attributes.find(attribute => attribute.id === value.attribute_id)
    )
  );
  const names = useRecordNames(workspace, {
    entity: referenced.flatMap(ids => ids.entity),
    asset: referenced.flatMap(ids => ids.asset)
  });

  const failure = results.find(result => result.error)?.error;
  if (failure) return <p role="alert">{errorMessage(failure)}</p>;
  // Until every level is known, a value could wrongly look missing or set elsewhere
  if (values.length < path.length) {
    return <p className={styles.main}>{t('common.loading')}</p>;
  }

  const levelName = (level: number) => levelNameOf(definition, allAttributes, level);
  const nameOf = (item: EntityTreeItem) => treeLabel(item, items, allAttributes);
  const textOf = (attribute: Attribute, value: LevelValue | undefined) =>
    displayValue(value?.value, attribute, names) || t('common.noValue');
  const editOf = (attribute: Attribute) =>
    pending[editKey(attribute.id, valueCell(attribute, locale, scope))];

  const sections = buildInheritance({
    path,
    levels: definition.levels,
    attributes,
    values,
    required
  });
  const shown = sections
    .map(section => ({
      ...section,
      rows: section.rows.filter(
        row =>
          !onlyNotable || row.hasGap || (showReviewed ? row.hasOverride : row.hasUnreviewedOverride)
      )
    }))
    .filter(section => section.rows.length > 0);
  const hasOverrides = sections.some(section => section.rows.some(row => row.hasOverride));
  const shownRows = shown.flatMap(section => section.rows);
  const selected = shownRows.find(row => row.attribute.id === selectedId) ?? shownRows[0];

  const openEditor = (id: string, attribute: string) =>
    void navigate({
      to: '/$workspace/catalog/$entityTypeId/$entityId',
      params: { workspace, entityTypeId, entityId: id },
      search: {
        // `*` for the channel opens the shared values
        ...(scope.catalog === unscoped ? { channel: scope.channel } : { catalog: scope.catalog }),
        locale,
        attribute
      }
    });
  const goToEditor = (id: string, attribute: string) => {
    if (unsaved && id !== entityId) setLeaveTo({ id, attribute });
    else openEditor(id, attribute);
  };

  const cellContent = (attribute: Attribute, cell: InheritanceCell) => {
    const text = 'resolved' in cell ? textOf(attribute, cell.resolved) : STATES[cell.state].label();
    return (
      <span className={styles.level} data-state={cell.state}>
        <Mark state={cell.state} />
        <span className={styles.content}>
          {'resolved' in cell && (
            <span className={styles.visuallyHidden}>{STATES[cell.state].label()}: </span>
          )}
          <span
            // What cannot be set here needs no more than its mark, which the legend explains
            className={cell.state === 'not_allowed' ? styles.visuallyHidden : styles.text}
            title={text}
          >
            {text}
          </span>
          {cell.state === 'override' && (
            <span className={styles.replaced}>
              {t('catalog.replacesValue', { value: textOf(attribute, cell.replaced) })}
            </span>
          )}
          {cell.state === 'override' && cell.resolved.review && (
            <span className={styles.chip}>{t('catalog.reviewed')}</span>
          )}
        </span>
      </span>
    );
  };

  return (
    <div className={styles.panel}>
      <div className={styles.main}>
        <div className={styles.controls}>
          <ul className={styles.legend} aria-label={t('catalog.inheritanceLegend')}>
            {(['set', 'inherited', 'override', 'missing', 'not_allowed'] as const).map(state => (
              <li key={state}>
                <Mark state={state} />
                {STATES[state].label()}
              </li>
            ))}
          </ul>
          <Switch checked={onlyNotable} onCheckedChange={setOnlyNotable}>
            {t('catalog.onlyOverridesAndGaps')}
          </Switch>
          {onlyNotable && (
            <Switch checked={showReviewed} onCheckedChange={setShowReviewed}>
              {t('catalog.showReviewed')}
            </Switch>
          )}
        </div>

        {shown.length === 0 ? (
          <p className={styles.muted}>
            {!onlyNotable
              ? t('catalog.thisFamilyHasNoAttributes')
              : hasOverrides
                ? t('catalog.onlyReviewedOverrides')
                : t('catalog.noOverridesOrGaps')}
          </p>
        ) : (
          <section
            className={styles.scroll}
            aria-label={t('catalog.inheritance')}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: lets the keyboard scroll the table
            tabIndex={0}
          >
            <table className={styles.table} style={{ '--levels': path.length } as CSSProperties}>
              <thead>
                <tr>
                  <th scope="col">{t('common.attribute')}</th>
                  {path.map(item => (
                    <th key={item.id} scope="col">
                      <span className={styles.muted}>{levelName(item.level)}</span>
                      <span className={styles.columnName}>{nameOf(item)}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              {shown.map(section => (
                <tbody key={section.level}>
                  <tr>
                    <th scope="rowgroup" colSpan={path.length + 1} className={styles.section}>
                      {t('catalog.definedOn', { level: levelName(section.level) })}
                    </th>
                  </tr>
                  {section.rows.map(row => (
                    <tr key={row.attribute.id} data-selected={row === selected || undefined}>
                      <th scope="row">
                        <button
                          type="button"
                          className={styles.attribute}
                          aria-pressed={row === selected}
                          onClick={() => setSelectedId(row.attribute.id)}
                        >
                          {row.attribute.label}{' '}
                          {editOf(row.attribute) && (
                            <span className={styles.chip}>{t('catalog.unsaved')}</span>
                          )}
                        </button>
                      </th>
                      {row.cells.map((cell, level) => (
                        <td key={path[level]?.id}>{cellContent(row.attribute, cell)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </section>
        )}
      </div>

      {selected && (
        <Resolution
          row={selected}
          path={path}
          levelName={levelName}
          nameOf={nameOf}
          textOf={value => textOf(selected.attribute, value)}
          edit={editOf(selected.attribute)}
          cell={valueCell(selected.attribute, locale, scope)}
          placeOf={value =>
            // A value for no locale or scope in particular is shared by all of them
            placeParts(value.from, catalogs, channels).join(' · ') ||
            scopeName(value.from, catalogs, channels)
          }
          canEdit={canEdit(selected.attribute)}
          canReview={value => canReview(selected.attribute, value)}
          reviewing={reviewing}
          onReview={onReview}
          onReset={() => onReset(selected.attribute)}
          onKeep={() => onKeep(selected.attribute)}
          onOpen={id => goToEditor(id, selected.attribute.id)}
        />
      )}

      <ConfirmDialog
        open={leaveTo !== null}
        title={t('catalog.switchVariant')}
        description={t('catalog.switchVariantDiscards')}
        pending={false}
        confirmLabel={t('catalog.discardAndSwitch')}
        onConfirm={() => {
          if (leaveTo) openEditor(leaveTo.id, leaveTo.attribute);
          setLeaveTo(null);
        }}
        onClose={() => setLeaveTo(null)}
      />
    </div>
  );
};

/** Why one attribute has the value it has on the open record, and what to do about it. */
const Resolution = ({
  row,
  path,
  levelName,
  nameOf,
  textOf,
  edit,
  cell,
  placeOf,
  canEdit,
  canReview,
  reviewing,
  onReset,
  onKeep,
  onReview,
  onOpen
}: {
  row: InheritanceRow;
  path: readonly EntityTreeItem[];
  levelName: (level: number) => string;
  nameOf: (item: EntityTreeItem) => string;
  textOf: (value: LevelValue | undefined) => string;
  edit: CellEdit | undefined;
  /** Where a value of the attribute is edited for the locale and scope shown */
  cell: ContentScope & { locale: string };
  /** The locale and scope a value is set for, in words */
  placeOf: (value: LevelValue) => string;
  canEdit: boolean;
  canReview: (value: LevelValue) => boolean;
  reviewing: boolean;
  onReset: () => void;
  onKeep: () => void;
  onReview: (value: LevelValue, reviewed: boolean) => void;
  onOpen: (id: string) => void;
}) => {
  const here = path.at(-1)!;
  const definer = path[row.owner]!;
  const last = row.cells.at(-1)!;
  const effective = 'resolved' in last ? last.resolved : undefined;
  const resetting =
    edit !== undefined && changeFromDraft(edit.attribute, edit.draft).action === 'clear';
  const obstacle = last.state === 'override' ? resetObstacle(last.resolved, cell) : null;
  // An inherited value can itself be an override, set between the defining level and this one
  const between =
    last.state === 'inherited'
      ? path.find(
          (item, level) =>
            item.id === last.resolved.from.entity_id && row.cells[level]?.state === 'override'
        )
      : undefined;

  return (
    <aside className={styles.inspector} aria-label={t('catalog.howItResolves')}>
      <h2>{row.attribute.label}</h2>

      <h3>{t('catalog.howItResolves')}</h3>
      <ol className={styles.chain}>
        {row.cells.map((step, level) => {
          const item = path[level]!;
          return (
            <li key={item.id}>
              <Mark state={step.state} />
              <span className={styles.content}>
                <span className={styles.muted}>
                  {levelName(level)} · {nameOf(item)}
                </span>
                {'resolved' in step && <span>{textOf(step.resolved)}</span>}
                <span className={styles.muted}>{STATES[step.state].label()}</span>
              </span>
            </li>
          );
        })}
      </ol>

      <div className={styles.effective}>
        <h3>{t('catalog.effectiveValue')}</h3>
        <span>{textOf(effective)}</span>
        {edit && <span className={styles.chip}>{t('catalog.unsaved')}</span>}
      </div>

      {last.state === 'override' && (
        <div className={styles.note}>
          <p>{t('catalog.overrideExplained', { name: nameOf(here) })}</p>
          {resetting && <p>{t('catalog.resetPending', { value: textOf(last.replaced) })}</p>}
          {canEdit && obstacle !== null && (
            <p>
              {obstacle === 'source'
                ? t('catalog.resetOtherSource', { source: sourceLabel(last.resolved.from.source) })
                : t('catalog.resetOtherPlace', { place: placeOf(last.resolved) })}
            </p>
          )}
          {canEdit && obstacle === null && (
            <div className={styles.actions}>
              <Button
                variant="outline"
                tone="neutral"
                size="sm"
                disabled={resetting}
                onClick={onReset}
              >
                {t('catalog.resetToInherited')}
              </Button>
              <Button
                variant="ghost"
                tone="neutral"
                size="sm"
                disabled={!resetting}
                onClick={onKeep}
              >
                {t('catalog.keepOverride')}
              </Button>
            </div>
          )}
          {last.resolved.review && (
            <p>
              {last.resolved.review.by
                ? t('catalog.reviewedBy', {
                    name: last.resolved.review.by.name,
                    date: format().dateTime(last.resolved.review.at)
                  })
                : t('catalog.reviewedAt', { date: format().dateTime(last.resolved.review.at) })}
            </p>
          )}
          {canReview(last.resolved) && (
            <Button
              variant="outline"
              tone="neutral"
              size="sm"
              // What is confirmed is the value that is saved, not the one being edited
              disabled={reviewing || edit !== undefined}
              onClick={() => onReview(last.resolved, last.resolved.review === null)}
            >
              {last.resolved.review ? t('catalog.removeReview') : t('catalog.markAsReviewed')}
            </Button>
          )}
        </div>
      )}

      {between && (
        <div className={styles.note}>
          <p>{t('catalog.overrideExplained', { name: nameOf(between) })}</p>
          <Button variant="outline" tone="neutral" size="sm" onClick={() => onOpen(between.id)}>
            {t('catalog.openEditorOn', { name: nameOf(between) })}
          </Button>
        </div>
      )}

      {row.hasGap && (
        <div className={styles.note} data-kind="gap">
          <p>{t('catalog.gapExplained', { level: levelName(row.owner) })}</p>
          <Button size="sm" onClick={() => onOpen(definer.id)}>
            {t('catalog.setValueOn', { name: nameOf(definer) })}
          </Button>
        </div>
      )}

      {!row.hasGap && (
        <div className={styles.actions}>
          <Button variant="outline" tone="neutral" size="sm" onClick={() => onOpen(definer.id)}>
            {t('catalog.openEditorOn', { name: nameOf(definer) })}
          </Button>
        </div>
      )}
    </aside>
  );
};

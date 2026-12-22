import { catalogsQuery } from '../../catalogs/catalogQueries';
import { placeParts, scopeChoices, scopeFromId, scopeId, sharedScope } from '../contentScope';
import { t } from '../../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { findReplace } from '@hyllahq/api-types/findReplace';
import { isUiEditable } from '@hyllahq/api-types/attributeOwnership';
import type { RecordItem } from '@hyllahq/api-types/recordsContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  type ClipboardEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { attributesQuery, errorMessage } from '../../attributes/attributeQueries';
import { useCan } from '../../auth/workspaceAccess';
import { channelsQuery } from '../../channels/channelQueries';
import { entityTypesQuery } from '../../entities/entityTypeQueries';
import { localesQuery } from '../../locales/localeQueries';
import { PageHeader } from '../../routes/PageHeader';
import { useWorkspaceId } from '../../workspaces/currentWorkspace';
import type { CatalogSearch } from '../CatalogPage';
import { BulkActionDialog } from '../bulk/BulkActionDialog';
import { selectedText } from '../bulk/bulkText';
import { selectionOf, useRecordSelection } from '../bulk/recordSelection';
import { ColumnChooser } from '../ColumnChooser';
import { filterOf } from '../searchFilter';
import { editKey, valueCell } from '../valueDraft';
import { widgetOf } from '../../attributeTypes/registry';
import {
  bulkRecords,
  cellErrors,
  countStaged,
  isGridEditable,
  parseTsv,
  pasteTargets,
  type RowResult,
  settle,
  type Staged,
  stageCell
} from './recordGrid';
import { gridRecordsQuery, sendBulk } from './recordGridQueries';
import styles from './RecordGridPage.module.css';

const DEFAULT_COLUMNS = 8;

/** The list's search, and the records ticked there when only those are to be edited. */
export type GridSearch = CatalogSearch & { records?: string[] };

type Cell = { row: number; col: number };

const textOf = (attribute: Attribute, value: unknown): string =>
  widgetOf(attribute.type).grid?.textOf(value, attribute.config) ?? '';

/** Client-side first pass; the server does the real validating when the changes are reviewed. */
const invalidText = (attribute: Attribute, text: string): string | null =>
  text.trim() === ''
    ? null
    : (widgetOf(attribute.type).grid?.check?.(text, attribute.config) ?? null);

/** Edits many records at once in a grid: records down, attributes across, saved after a review. */
export const RecordGridPage = ({
  entityTypeId,
  search
}: {
  entityTypeId: string;
  search: GridSearch;
}) => {
  const { records: only, ...listSearch } = search;
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const canEdit = useCan('data.edit');
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const entityType = entityTypes.data?.find(type => type.id === entityTypeId);
  const attributesResult = useQuery(attributesQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const records = useQuery(
    gridRecordsQuery(workspace, {
      entityTypeId,
      filter: filterOf(listSearch)
    })
  );

  const [scope, setScope] = useState(sharedScope);
  const [locale, setLocale] = useState<string | null>(null);
  const [showVariants, setShowVariants] = useState(true);
  // The columns the user chose here; until then, those of the list or else the first few
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [staged, setStaged] = useState<Staged>({});
  const [errors, setErrors] = useState<Record<string, Record<string, string>>>({});
  const [anchor, setAnchor] = useState<Cell>({ row: 0, col: 0 });
  const [focus, setFocus] = useState<Cell>({ row: 0, col: 0 });
  const [editing, setEditing] = useState<{ cell: Cell; seed: string } | null>(null);
  const [review, setReview] = useState<RowResult[] | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const selection = useRecordSelection(JSON.stringify([entityTypeId, filterOf(listSearch)]));
  const [bulkOpen, setBulkOpen] = useState(false);

  const allLocales = locales.data ?? [];
  const channelList = channels.data ?? [];
  const scopes = scopeChoices(catalogs.data ?? [], channelList);
  const selectedChannel = channelList.find(candidate => candidate.code === scope.channel);
  const localeList = useMemo(
    () =>
      selectedChannel && selectedChannel.locale_codes.length > 0
        ? allLocales.filter(candidate => selectedChannel.locale_codes.includes(candidate.code))
        : allLocales,
    [allLocales, selectedChannel]
  );
  useEffect(() => {
    if (!localeList.some(candidate => candidate.code === locale)) {
      setLocale(localeList[0]?.code ?? null);
    }
  }, [localeList, locale]);

  const attributes = useMemo(
    () => new Map((attributesResult.data ?? []).map(attribute => [attribute.id, attribute])),
    [attributesResult.data]
  );
  const editableAttributes = useMemo(
    () => (attributesResult.data ?? []).filter(isGridEditable),
    [attributesResult.data]
  );
  const columns = useMemo(() => {
    const ids = chosen ?? search.columns ?? [];
    const picked = editableAttributes.filter(attribute => ids.includes(attribute.id));
    return chosen === null && picked.length === 0
      ? editableAttributes.slice(0, DEFAULT_COLUMNS)
      : picked;
  }, [editableAttributes, chosen, search.columns]);

  const items = records.data ?? [];
  const byId = useMemo(() => new Map(items.map(item => [item.id, item])), [items]);
  const rows = useMemo(() => {
    // Roots first, each followed by its variants, indented by depth
    const depth = (item: RecordItem): number => {
      let level = 0;
      for (let p = byId.get(item.parent_id ?? ''); p; p = byId.get(p.parent_id ?? '')) level += 1;
      return level;
    };
    const children = new Map<string, RecordItem[]>();
    for (const item of items) {
      if (item.parent_id)
        children.set(item.parent_id, [...(children.get(item.parent_id) ?? []), item]);
    }
    const ordered: { item: RecordItem; depth: number }[] = [];
    const visit = (item: RecordItem) => {
      ordered.push({ item, depth: depth(item) });
      if (showVariants) for (const child of children.get(item.id) ?? []) visit(child);
    };
    const chosenRoots = only ? new Set(only) : null;
    for (const item of items) {
      const isRoot = !item.parent_id || !byId.has(item.parent_id);
      if (isRoot && (!chosenRoots || chosenRoots.has(item.id))) visit(item);
    }
    return ordered;
  }, [items, byId, showVariants, only]);

  const canEditCell = useCallback(
    (attribute: Attribute) => canEdit && isUiEditable(attribute.sources ?? []),
    [canEdit]
  );

  /** The saved text of a cell, whether it is the record's own or comes from a parent. */
  const savedOf = useCallback(
    (item: RecordItem, attribute: Attribute) => {
      const at = valueCell(attribute, locale ?? '*', scope);
      for (
        let current: RecordItem | undefined = item;
        current;
        current = byId.get(current.parent_id ?? '')
      ) {
        const own = current.values?.find(
          value =>
            value.attribute_id === attribute.id &&
            value.locale === at.locale &&
            scopeId(value) === scopeId(at)
        );
        if (own)
          return {
            text: textOf(attribute, own.value),
            inherited: current !== item,
            source: own.source
          };
      }
      return { text: '', inherited: false, source: '' };
    },
    [byId, locale, scope]
  );

  const stagedOf = (item: RecordItem, attribute: Attribute) => {
    const at = valueCell(attribute, locale ?? '*', scope);
    return staged[item.id]?.[editKey(attribute.id, at)];
  };

  const textAt = useCallback(
    (cell: Cell) => {
      const row = rows[cell.row];
      const attribute = columns[cell.col];
      if (!row || !attribute) return '';
      const pending =
        staged[row.item.id]?.[editKey(attribute.id, valueCell(attribute, locale ?? '*', scope))];
      return pending ? pending.text : savedOf(row.item, attribute).text;
    },
    [rows, columns, staged, savedOf, locale, scope]
  );

  const setText = useCallback(
    (cell: Cell, text: string) => {
      const row = rows[cell.row];
      const attribute = columns[cell.col];
      if (!row || !attribute || !canEditCell(attribute)) return;
      const saved = savedOf(row.item, attribute);
      // An inherited value is not the record's own: typing the same text still sets it
      const savedText = saved.inherited ? '' : saved.text;
      setStaged(current =>
        stageCell(current, row.item.id, attribute, locale ?? '*', scope, text, savedText)
      );
      setReview(null);
      setErrors(current => {
        const { [row.item.id]: _gone, ...rest } = current;
        return rest;
      });
    },
    [rows, columns, canEditCell, savedOf, locale, scope]
  );

  const range = {
    r0: Math.min(anchor.row, focus.row),
    r1: Math.max(anchor.row, focus.row),
    c0: Math.min(anchor.col, focus.col),
    c1: Math.max(anchor.col, focus.col)
  };

  const move = (cell: Cell, dr: number, dc: number): Cell => ({
    row: Math.max(0, Math.min(rows.length - 1, cell.row + dr)),
    col: Math.max(0, Math.min(columns.length - 1, cell.col + dc))
  });

  const select = (cell: Cell, extend: boolean) => {
    setFocus(cell);
    if (!extend) setAnchor(cell);
  };

  const fillDown = () => {
    for (let c = range.c0; c <= range.c1; c += 1) {
      const source = textAt({ row: range.r0, col: c });
      for (let r = range.r0 + 1; r <= range.r1; r += 1) setText({ row: r, col: c }, source);
    }
  };

  const clearRange = () => {
    for (let r = range.r0; r <= range.r1; r += 1)
      for (let c = range.c0; c <= range.c1; c += 1) setText({ row: r, col: c }, '');
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (editing || rows.length === 0 || columns.length === 0) return;
    const extend = event.shiftKey;
    const mod = event.metaKey || event.ctrlKey;
    const arrows: Record<string, [number, number]> = {
      ArrowDown: [1, 0],
      ArrowUp: [-1, 0],
      ArrowRight: [0, 1],
      ArrowLeft: [0, -1]
    };
    const arrow = arrows[event.key];
    if (arrow) {
      event.preventDefault();
      select(move(focus, arrow[0], arrow[1]), extend);
    } else if (event.key === 'Tab') {
      event.preventDefault();
      select(move(focus, 0, extend ? -1 : 1), false);
    } else if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault();
      const attribute = columns[focus.col];
      if (attribute && canEditCell(attribute)) setEditing({ cell: focus, seed: textAt(focus) });
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      clearRange();
    } else if (mod && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      fillDown();
    } else if (mod && event.key.toLowerCase() === 'c') {
      event.preventDefault();
      const lines: string[] = [];
      for (let r = range.r0; r <= range.r1; r += 1) {
        const line: string[] = [];
        for (let c = range.c0; c <= range.c1; c += 1) line.push(textAt({ row: r, col: c }));
        lines.push(line.join('\t'));
      }
      void navigator.clipboard.writeText(lines.join('\n'));
    } else if (!mod && event.key.length === 1) {
      const attribute = columns[focus.col];
      if (attribute && canEditCell(attribute)) setEditing({ cell: focus, seed: event.key });
      event.preventDefault();
    }
  };

  const onPaste = (event: ClipboardEvent) => {
    if (editing) return;
    event.preventDefault();
    const targets = pasteTargets(
      { row: range.r0, col: range.c0 },
      parseTsv(event.clipboardData.getData('text')),
      rows.length,
      columns.length
    );
    for (const target of targets) setText({ row: target.row, col: target.col }, target.text);
  };

  const clientErrors = useMemo(() => {
    const result: Record<string, Record<string, string>> = {};
    for (const [rowId, cells] of Object.entries(staged)) {
      for (const [key, cell] of Object.entries(cells)) {
        const attribute = attributes.get(cell.attributeId);
        const problem = attribute ? invalidText(attribute, cell.text) : null;
        if (problem) result[rowId] = { ...result[rowId], [key]: problem };
      }
    }
    return result;
  }, [staged, attributes]);
  const clientErrorCount = Object.values(clientErrors).reduce(
    (n, row) => n + Object.keys(row).length,
    0
  );
  const serverErrorCount = Object.keys(errors).length;
  const editCount = countStaged(staged);

  const check = useMutation({
    mutationFn: () => sendBulk(workspace, bulkRecords(staged, attributes), true),
    onSuccess: results => {
      setErrors(cellErrors(results));
      setReview(results);
    }
  });
  const save = useMutation({
    mutationFn: () => sendBulk(workspace, bulkRecords(staged, attributes), false),
    onSuccess: async results => {
      setStaged(current => settle(current, results));
      setErrors(cellErrors(results));
      setReview(null);
      const failed = results.filter(result => result.status === 'error').length;
      setMessage(
        failed === 0
          ? t('catalog.savedRecords', {
              count: results.filter(result => result.status !== 'unchanged').length
            })
          : t('catalog.recordsNotSaved', { count: failed })
      );
      await queryClient.invalidateQueries({ queryKey: ['records'] });
      await queryClient.invalidateQueries({ queryKey: ['entities'] });
    }
  });

  const labelOf = (item: RecordItem) => {
    const text = item.values?.find(value => typeof value.value === 'string' && value.value !== '');
    return (text?.value as string | undefined) ?? item.identifiers?.[0]?.id ?? item.id.slice(0, 8);
  };

  const reviewRows = (review ?? []).flatMap(result => {
    const item = byId.get(result.ref ?? '');
    return item ? [{ result, item }] : [];
  });
  const reviewErrors = reviewRows.filter(({ result }) => result.status === 'error').length;

  if (!entityType) return null;

  return (
    <div className={styles.screen}>
      <div style={{ padding: '1.25rem 1.25rem 0' }}>
        <PageHeader
          eyebrow={t('catalog.catalogBulkEdit')}
          title={entityType.label}
          subtitle={
            records.data
              ? t(showVariants ? 'catalog.recordsWithVariants' : 'catalog.recordCount', {
                  count: rows.length
                })
              : undefined
          }
        >
          <Link
            to="/$workspace/catalog/$entityTypeId"
            params={{ workspace, entityTypeId }}
            search={listSearch}
          >
            <Button variant="outline">{t('catalog.backToList')}</Button>
          </Link>
        </PageHeader>
      </div>
      <div className={styles.toolbar}>
        <Select
          value={scopeId(scope)}
          onValueChange={value => setScope(scopeFromId(String(value)))}
          items={scopes}
        >
          <SelectTrigger aria-label={t('catalog.contentScope')} size="sm" />
          <SelectContent>
            {scopes.map(candidate => (
              <SelectItem key={candidate.value} value={candidate.value}>
                {candidate.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {localeList.length > 0 && (
          <Select
            value={locale ?? ''}
            onValueChange={value => setLocale(String(value))}
            items={localeList.map(candidate => ({ value: candidate.code, label: candidate.label }))}
          >
            <SelectTrigger aria-label={t('common.locale')} size="sm" />
            <SelectContent>
              {localeList.map(candidate => (
                <SelectItem key={candidate.code} value={candidate.code}>
                  {candidate.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Checkbox
          checked={showVariants}
          onCheckedChange={checked => setShowVariants(checked === true)}
        >
          {t('catalog.showVariants')}
        </Checkbox>
        <ColumnChooser
          attributes={editableAttributes}
          visible={columns.map(attribute => attribute.id)}
          onToggle={id => {
            const shown = columns.map(attribute => attribute.id);
            setChosen(shown.includes(id) ? shown.filter(other => other !== id) : [...shown, id]);
          }}
        />
        <div className={styles.spacer} />
        {canEdit && (
          <>
            <Button variant="outline" size="sm" onClick={fillDown} disabled={range.r0 === range.r1}>
              {t('catalog.fillDown')}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setFindOpen(true)}>
              {t('catalog.findReplace')}
            </Button>
            {/* A bulk action is saved by its job, so cell edits must be saved or discarded first */}
            <Button
              size="sm"
              onClick={() => setBulkOpen(true)}
              disabled={editCount > 0 || rows.length === 0}
              title={editCount > 0 ? t('catalog.saveOrDiscardTheEdits') : undefined}
            >
              {selection.ids.size > 0
                ? t('catalog.bulkActionOn', { total: selection.ids.size })
                : t('catalog.bulkAction')}
            </Button>
          </>
        )}
      </div>

      {/* biome-ignore lint/a11y/useSemanticElements: a spreadsheet-style grid, not a table of data */}
      <div
        ref={scroller}
        className={styles.scroll}
        tabIndex={0}
        role="grid"
        aria-label={t('common.records')}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      >
        <table className={styles.grid}>
          <thead>
            <tr>
              <th className={styles.nameHead}>
                <span className={styles.row}>
                  {canEdit && (
                    <Checkbox
                      aria-label={t('catalog.selectAllRecords')}
                      checked={rows.length > 0 && selection.ids.size === rows.length}
                      indeterminate={selection.ids.size > 0 && selection.ids.size < rows.length}
                      onCheckedChange={checked =>
                        selection.set(
                          rows.map(({ item }) => item.id),
                          checked === true
                        )
                      }
                    />
                  )}
                  {t('common.record')}
                </span>
              </th>
              {columns.map(attribute => (
                <th key={attribute.id}>
                  {attribute.label}{' '}
                  {!canEditCell(attribute) && (
                    <span className={styles.badge}>{t('catalog.readOnly')}</span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ item, depth }, r) => (
              <tr key={item.id}>
                <td className={styles.name} style={{ paddingLeft: `${0.625 + depth * 1.25}rem` }}>
                  <span className={styles.row}>
                    {canEdit && (
                      <Checkbox
                        aria-label={t('catalog.select2', { labelOf: labelOf(item) })}
                        checked={selection.ids.has(item.id)}
                        onCheckedChange={checked => selection.set([item.id], checked === true)}
                      />
                    )}
                    <Link
                      to="/$workspace/catalog/$entityTypeId/$entityId"
                      params={{ workspace, entityTypeId, entityId: item.id }}
                    >
                      {labelOf(item)}
                    </Link>
                  </span>
                </td>
                {columns.map((attribute, c) => {
                  const saved = savedOf(item, attribute);
                  const pending = stagedOf(item, attribute);
                  const key = editKey(attribute.id, valueCell(attribute, locale ?? '*', scope));
                  const error =
                    clientErrors[item.id]?.[key] ?? errors[item.id]?.[key] ?? errors[item.id]?.[''];
                  const inRange = r >= range.r0 && r <= range.r1 && c >= range.c0 && c <= range.c1;
                  const isFocus = focus.row === r && focus.col === c;
                  const isEditing = editing?.cell.row === r && editing.cell.col === c;
                  const locked = !canEditCell(attribute);
                  const shown = pending ? pending.text : saved.text;
                  return (
                    <td key={attribute.id}>
                      {isEditing ? (
                        <CellEditor
                          attribute={attribute}
                          seed={editing.seed}
                          onDone={(text, move) => {
                            setEditing(null);
                            if (text !== null) setText({ row: r, col: c }, text);
                            if (move) select({ row: r + move, col: c }, false);
                            scroller.current?.focus();
                          }}
                        />
                      ) : (
                        // biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useSemanticElements: cells are focused through the grid, which takes the keys
                        <div
                          role="gridcell"
                          className={[
                            styles.cell,
                            inRange ? styles.selected : '',
                            isFocus ? styles.focus : '',
                            pending ? styles.edited : '',
                            !pending && saved.inherited ? styles.inherited : '',
                            locked ? styles.locked : '',
                            error ? styles.invalid : ''
                          ].join(' ')}
                          title={
                            error ??
                            (saved.inherited && !pending
                              ? t('catalog.inheritedFromAParent')
                              : undefined)
                          }
                          onMouseDown={event => select({ row: r, col: c }, event.shiftKey)}
                          onDoubleClick={() => {
                            if (!locked) setEditing({ cell: { row: r, col: c }, seed: shown });
                          }}
                        >
                          {!pending && saved.inherited && <span aria-hidden="true">↓</span>}
                          <span>{shown}</span>
                          {error && <span className={styles.bad}>!</span>}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className={styles.footer}>
        <span>
          {t('catalog.editsIn', {
            edits: t('catalog.editCount', { count: editCount }),
            records: t('catalog.recordCount', { count: Object.keys(staged).length })
          })}
        </span>
        {clientErrorCount + serverErrorCount > 0 && (
          <span className={styles.bad}>
            {clientErrorCount + serverErrorCount} {t('catalog.withProblems')}
          </span>
        )}
        {message && <span className={styles.muted}>{message}</span>}
        {(check.error ?? save.error) && (
          <span className={styles.bad}>{errorMessage(check.error ?? save.error)}</span>
        )}
        <div className={styles.spacer} />
        <Button
          variant="outline"
          disabled={editCount === 0}
          onClick={() => {
            setStaged({});
            setErrors({});
            setReview(null);
          }}
        >
          {t('common.discard')}
        </Button>
        <Button
          disabled={editCount === 0 || clientErrorCount > 0 || check.isPending}
          onClick={() => {
            setMessage(null);
            check.mutate();
          }}
        >
          {check.isPending ? t('catalog.checking') : t('catalog.reviewChanges')}
        </Button>
      </div>

      <Dialog open={review !== null} onOpenChange={open => !open && setReview(null)}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>{t('catalog.reviewChanges')}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <p className={styles.muted}>
              {t('catalog.nothingIsSavedYet')}{' '}
              {reviewErrors > 0
                ? t('catalog.recordsHaveProblemsAndWill', { reviewErrors })
                : t('catalog.allRecordsPassedTheChecks')}
            </p>
            <table className={styles.reviewTable}>
              <thead>
                <tr>
                  <th>{t('common.record')}</th>
                  <th>{t('common.attribute')}</th>
                  <th>{t('common.change')}</th>
                </tr>
              </thead>
              <tbody>
                {reviewRows.flatMap(({ result, item }) =>
                  result.status === 'error'
                    ? [
                        <tr key={item.id}>
                          <td>{labelOf(item)}</td>
                          <td colSpan={2} className={styles.bad}>
                            {result.error?.message}
                          </td>
                        </tr>
                      ]
                    : (result.changes ?? []).map(change => (
                        <tr
                          key={`${item.id}:${change.attribute_id}:${change.locale}:${change.catalog}:${change.channel}`}
                        >
                          <td>{labelOf(item)}</td>
                          <td>
                            {[
                              attributes.get(change.attribute_id)?.label ?? change.attribute_id,
                              ...placeParts(change, catalogs.data, channels.data)
                            ].join(' · ')}
                          </td>
                          <td>
                            <span className={styles.before}>{String(change.before ?? '')}</span>{' '}
                            {String(change.after ?? '—')}
                          </td>
                        </tr>
                      ))
                )}
              </tbody>
            </table>
          </DialogBody>
          <DialogActions>
            <Button variant="outline" onClick={() => setReview(null)}>
              {t('catalog.backToGrid')}
            </Button>
            <Button
              disabled={reviewRows.length === reviewErrors || save.isPending}
              onClick={() => save.mutate()}
            >
              {save.isPending
                ? t('common.saving')
                : t('catalog.saveRecords', { count: reviewRows.length - reviewErrors })}
            </Button>
          </DialogActions>
        </DialogContent>
      </Dialog>

      {bulkOpen && (
        <BulkActionDialog
          entityTypeId={entityTypeId}
          selection={selectionOf(
            entityTypeId,
            { ids: selection.ids, all: false },
            filterOf(listSearch)
          )}
          selectionLabel={
            selection.ids.size > 0
              ? selectedText(selection.ids.size)
              : t('catalog.everyRecordOfTheGrid')
          }
          locale={locale ?? undefined}
          scope={scopeId(scope) === scopeId(sharedScope) ? undefined : scope}
          onClose={() => setBulkOpen(false)}
        />
      )}

      <FindReplaceDialog
        open={findOpen}
        onClose={() => setFindOpen(false)}
        cells={() => {
          const single = range.r0 === range.r1 && range.c0 === range.c1;
          const cells: Cell[] = [];
          for (let r = single ? 0 : range.r0; r <= (single ? rows.length - 1 : range.r1); r += 1)
            for (
              let c = single ? 0 : range.c0;
              c <= (single ? columns.length - 1 : range.c1);
              c += 1
            ) {
              const attribute = columns[c];
              if (
                attribute &&
                canEditCell(attribute) &&
                (attribute.type === 'text' || attribute.type === 'rich_text')
              )
                cells.push({ row: r, col: c });
            }
          return cells.map(cell => ({ cell, text: textAt(cell) }));
        }}
        scopeLabel={
          range.r0 === range.r1 && range.c0 === range.c1
            ? t('catalog.allTextCells')
            : t('catalog.theSelectedCells')
        }
        onApply={changes => {
          for (const { cell, text } of changes) setText(cell, text);
          setFindOpen(false);
        }}
      />
    </div>
  );
};

const CellEditor = ({
  attribute,
  seed,
  onDone
}: {
  attribute: Attribute;
  seed: string;
  onDone: (text: string | null, move: number) => void;
}) => {
  const [text, setText] = useState(seed);
  const done = useRef(false);
  const finish = (value: string | null, move = 0) => {
    if (done.current) return;
    done.current = true;
    onDone(value, move);
  };
  const keys = (event: KeyboardEvent, value: string) => {
    if (event.key === 'Enter') finish(value, 1);
    else if (event.key === 'Escape') finish(null);
    else if (event.key === 'Tab') finish(value);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const grid = widgetOf(attribute.type).grid;
  const options = grid?.options?.(attribute.config);
  if (options) {
    return (
      <select
        className={styles.editor}
        // biome-ignore lint/a11y/noAutofocus: the editor opens where the user is typing
        autoFocus
        value={text}
        onChange={event => finish(event.target.value)}
        onBlur={() => finish(null)}
        onKeyDown={event => keys(event, text)}
      >
        <option value="" />
        {options.map(option => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      className={styles.editor}
      type={grid?.input ?? 'text'}
      // biome-ignore lint/a11y/noAutofocus: the editor opens where the user is typing
      autoFocus
      value={text}
      onChange={event => setText(event.target.value)}
      onBlur={() => finish(text)}
      onKeyDown={event => keys(event, text)}
    />
  );
};

const FindReplaceDialog = ({
  open,
  onClose,
  cells,
  scopeLabel,
  onApply
}: {
  open: boolean;
  onClose: () => void;
  cells: () => { cell: Cell; text: string }[];
  scopeLabel: string;
  onApply: (changes: { cell: Cell; text: string }[]) => void;
}) => {
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeValue, setWholeValue] = useState(false);
  const changes = open
    ? cells().flatMap(({ cell, text }) => {
        const result = findReplace(text, find, replace, { matchCase, wholeValue });
        return result === null ? [] : [{ cell, text: result }];
      })
    : [];
  return (
    <Dialog open={open} onOpenChange={next => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('catalog.findReplace')}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div className={styles.chooser}>
            <Input
              aria-label={t('catalog.find')}
              placeholder={t('catalog.find')}
              value={find}
              onChange={e => setFind(e.target.value)}
            />
            <Input
              aria-label={t('catalog.replaceWith')}
              placeholder={t('catalog.replaceWith')}
              value={replace}
              onChange={e => setReplace(e.target.value)}
            />
            <Checkbox
              checked={matchCase}
              onCheckedChange={checked => setMatchCase(checked === true)}
            >
              {t('catalog.matchCase')}
            </Checkbox>
            <Checkbox
              checked={wholeValue}
              onCheckedChange={checked => setWholeValue(checked === true)}
            >
              {t('catalog.wholeValue')}
            </Checkbox>
            <p className={styles.muted}>
              {find === ''
                ? t('catalog.searchesInThisScope', { scopeLabel })
                : t('catalog.cellsInWillChangeYou', { count: changes.length, scopeLabel })}
            </p>
          </div>
        </DialogBody>
        <DialogActions>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={changes.length === 0} onClick={() => onApply(changes)}>
            {t('catalog.replaceInCells', { count: changes.length })}
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};

import { scopeChoices, scopeFromId, scopeId } from '../catalog/contentScope';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { assetRolesQuery } from '../assets/entityAssetQueries';
import { attributesQuery } from '../attributes/attributeQueries';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { channelsQuery } from '../channels/channelQueries';
import { IdentifierSystemSelect } from '../entities/IdentifierSystemSelect';
import { relationTypesQuery } from '../relations/relationQueries';
import { localesQuery } from '../locales/localeQueries';
import {
  type ColumnDraft,
  guessValueMap,
  type LinkDraft,
  type MappableAttribute,
  optionsOf,
  sampleCodes,
  takesReferenceSystem,
  takesValueMap,
  withAttribute
} from './transferDraft';
import styles from './TransfersPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The attributes a column can be mapped to: those in use. */
export const useMappableAttributes = () => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const mappable: MappableAttribute[] = (attributes.data ?? []).filter(
    attribute => !attribute.archived
  );
  return { mappable, error: attributes.error };
};

const ValueMapEditor = ({
  draft,
  attribute,
  samples,
  onChange
}: {
  draft: ColumnDraft;
  attribute: MappableAttribute;
  samples: readonly string[];
  onChange: (map: Record<string, string> | undefined) => void;
}) => {
  const [code, setCode] = useState('');
  const options = optionsOf(attribute);
  const map = draft.value_map ?? {};
  const entries = Object.entries(map);
  const set = (next: Record<string, string>) =>
    onChange(Object.keys(next).length === 0 ? undefined : next);
  const add = () => {
    const trimmed = code.trim();
    if (trimmed === '' || map[trimmed] !== undefined) return;
    set(guessValueMap([trimmed], options, map));
    setCode('');
  };

  return (
    <details className={styles.valueMap}>
      <summary>
        {entries.length === 0
          ? t('transfers.cellsHoldOptionCodes')
          : t('transfers.valueMapCodes', { total: entries.length })}
      </summary>
      <div className={styles.valueMapBody}>
        {entries.length === 0 && samples.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              set(guessValueMap(sampleCodes(samples, attribute.type === 'multi_select'), options))
            }
          >
            {t('transfers.mapTheCodesInThe')}
          </Button>
        )}
        {entries.map(([from, to]) => (
          <div key={from} className={styles.valueMapRow}>
            <span className={styles.mono}>{from}</span>
            <span aria-hidden="true">→</span>
            <select
              aria-label={t('transfers.optionFor', { from })}
              className={styles.select}
              data-unmapped={to === '' || undefined}
              value={to}
              onChange={event => set({ ...map, [from]: event.target.value })}
            >
              <option value="">{t('transfers.choose')}</option>
              {options.map(option => (
                <option key={option.code} value={option.code}>
                  {option.label} ({option.code})
                </option>
              ))}
            </select>
            <button
              type="button"
              className={styles.textButton}
              aria-label={t('transfers.remove2', { from })}
              onClick={() => {
                const { [from]: _, ...rest } = map;
                set(rest);
              }}
            >
              {t('common.remove')}
            </button>
          </div>
        ))}
        <div className={styles.valueMapRow}>
          <Input
            aria-label={t('transfers.upstreamCodeFor', { column: draft.column })}
            size="sm"
            value={code}
            placeholder={t('transfers.upstreamCode')}
            onChange={event => setCode(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                add();
              }
            }}
          />
          <Button size="sm" variant="ghost" onClick={add} disabled={code.trim() === ''}>
            {t('transfers.addCode')}
          </Button>
        </div>
        <p className={styles.muted}>{t('transfers.withAValueMapA')}</p>
      </div>
    </details>
  );
};

const LINK_KINDS = ['category', 'relation', 'parent', 'asset'] as const;

const newLink = (kind: (typeof LINK_KINDS)[number]): LinkDraft => {
  if (kind === 'category') return { kind, tree_code: '' };
  if (kind === 'asset') return { kind, role_code: '' };
  return kind === 'relation'
    ? { kind, relation_type_code: '', system: '', direction: 'outgoing' }
    : { kind, system: '' };
};

/** What a column that links is linked by: a tree, a relation type, a system or an asset role. */
const LinkEditor = ({
  draft,
  link,
  onChange
}: {
  draft: ColumnDraft;
  link: LinkDraft;
  onChange: (link: LinkDraft) => void;
}) => {
  const workspace = useWorkspaceId();
  const trees = useQuery({ ...categoryTreesQuery(workspace), enabled: link.kind === 'category' });
  const roles = useQuery({ ...assetRolesQuery(workspace), enabled: link.kind === 'asset' });
  const relationTypes = useQuery({
    ...relationTypesQuery(workspace),
    enabled: link.kind === 'relation'
  });
  if (link.kind === 'category') {
    return (
      <>
        <select
          aria-label={t('transfers.linkTree', { column: draft.column })}
          className={styles.select}
          data-unmapped={link.tree_code === '' || undefined}
          value={link.tree_code}
          onChange={event => onChange({ ...link, tree_code: event.target.value })}
        >
          <option value="">{t('transfers.choose')}</option>
          {(trees.data ?? []).map(tree => (
            <option key={tree.code} value={tree.code}>
              {tree.label} ({tree.code})
            </option>
          ))}
        </select>
        <p className={styles.muted}>{t('transfers.categoriesHint')}</p>
      </>
    );
  }
  if (link.kind === 'asset') {
    return (
      <>
        <select
          aria-label={t('transfers.linkAssetRole', { column: draft.column })}
          className={styles.select}
          data-unmapped={link.role_code === '' || undefined}
          value={link.role_code}
          onChange={event => onChange({ ...link, role_code: event.target.value })}
        >
          <option value="">{t('transfers.choose')}</option>
          {(roles.data ?? []).map(role => (
            <option key={role.code} value={role.code}>
              {role.label} ({role.code})
            </option>
          ))}
        </select>
        <p className={styles.muted}>{t('transfers.assetUrlsHint')}</p>
      </>
    );
  }
  const system = (
    <IdentifierSystemSelect
      aria-label={t('transfers.linkSystem', { column: draft.column })}
      className={styles.select}
      data-unmapped={link.system === '' || undefined}
      value={link.system}
      onChange={system => onChange({ ...link, system })}
    />
  );
  if (link.kind === 'parent') {
    return (
      <>
        {system}
        <p className={styles.muted}>{t('transfers.parentHint')}</p>
      </>
    );
  }
  return (
    <>
      <select
        aria-label={t('transfers.linkRelationType', { column: draft.column })}
        className={styles.select}
        data-unmapped={link.relation_type_code === '' || undefined}
        value={link.relation_type_code}
        onChange={event => onChange({ ...link, relation_type_code: event.target.value })}
      >
        <option value="">{t('transfers.choose')}</option>
        {(relationTypes.data ?? []).map(type => (
          <option key={type.code} value={type.code}>
            {type.label} ({type.code})
          </option>
        ))}
      </select>
      <select
        aria-label={t('transfers.linkDirection', { column: draft.column })}
        className={styles.select}
        value={link.direction}
        onChange={event =>
          onChange({ ...link, direction: event.target.value as 'outgoing' | 'incoming' })
        }
      >
        <option value="outgoing">{t('transfers.linkOutgoing')}</option>
        <option value="incoming">{t('transfers.linkIncoming')}</option>
      </select>
      {system}
    </>
  );
};

/**
 * How each column of a file is imported: the attribute, locale and scope it sets, and how its
 * cells are read. The column that identifies records is not mapped.
 */
export const MappingTable = ({
  drafts,
  matchColumn,
  samplesOf,
  onChange
}: {
  drafts: readonly ColumnDraft[];
  matchColumn: string;
  /** The non-empty sample cells of a column, if a file was read. */
  samplesOf: (index: number) => readonly string[];
  onChange: (index: number, next: ColumnDraft) => void;
}) => {
  const workspace = useWorkspaceId();
  const { mappable } = useMappableAttributes();
  const locales = useQuery(localesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const enabledLocales = (locales.data ?? []).filter(locale => locale.enabled);
  const attributeOf = (id: string | null) =>
    mappable.find(attribute => attribute.id === id) ?? null;

  return (
    <div className={styles.scroll}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('transfers.column')}</TableHead>
            <TableHead>{t('transfers.sample')}</TableHead>
            <TableHead>{t('common.attribute')}</TableHead>
            <TableHead>{t('common.locale')}</TableHead>
            <TableHead>{t('catalog.contentScope')}</TableHead>
            <TableHead>{t('transfers.cells')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {drafts.map((draft, index) => {
            const attribute = attributeOf(draft.attribute_id);
            const isKey = draft.column === matchColumn;
            const samples = samplesOf(index);
            const change = (next: ColumnDraft) => onChange(index, next);
            return (
              <TableRow key={draft.column}>
                <TableCell className={styles.mono}>{draft.column}</TableCell>
                <TableCell className={styles.sample}>{samples[0] ?? ''}</TableCell>
                <TableCell>
                  {isKey ? (
                    <span className={styles.muted}>{t('common.identifier')}</span>
                  ) : (
                    <select
                      aria-label={t('transfers.attributeFor', { column: draft.column })}
                      className={styles.select}
                      data-unmapped={
                        (draft.attribute_id === null && draft.link === undefined) || undefined
                      }
                      value={draft.link ? `@${draft.link.kind}` : (draft.attribute_id ?? '')}
                      onChange={event => {
                        const value = event.target.value;
                        const kind = LINK_KINDS.find(candidate => `@${candidate}` === value);
                        change(
                          kind
                            ? { ...withAttribute(draft, null), link: newLink(kind) }
                            : withAttribute(draft, attributeOf(value))
                        );
                      }}
                    >
                      <option value="">{t('transfers.ignoreColumn')}</option>
                      <option value="@category">{t('transfers.linkCategory')}</option>
                      <option value="@relation">{t('transfers.linkRelation')}</option>
                      <option value="@parent">{t('transfers.linkParent')}</option>
                      <option value="@asset">{t('transfers.linkAsset')}</option>
                      {mappable.map(candidate => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.label} ({candidate.code})
                        </option>
                      ))}
                    </select>
                  )}
                </TableCell>
                <TableCell>
                  {!isKey && attribute?.localizable && (
                    <select
                      aria-label={t('transfers.localeFor', { column: draft.column })}
                      className={styles.select}
                      value={draft.locale}
                      onChange={event => change({ ...draft, locale: event.target.value })}
                    >
                      <option value="">{t('transfers.choose')}</option>
                      {enabledLocales.map(locale => (
                        <option key={locale.code} value={locale.code}>
                          {locale.label}
                        </option>
                      ))}
                    </select>
                  )}
                </TableCell>
                <TableCell>
                  {!isKey && attribute?.scopable && (
                    <select
                      aria-label={t('transfers.channelFor', { column: draft.column })}
                      className={styles.select}
                      value={draft.channel === '' ? '' : scopeId(draft)}
                      onChange={event =>
                        change({
                          ...draft,
                          ...(event.target.value === ''
                            ? { catalog: '*', channel: '' }
                            : scopeFromId(event.target.value))
                        })
                      }
                    >
                      <option value="">{t('transfers.choose')}</option>
                      {/* A column without a scope would set shared values, which imports refuse */}
                      {scopeChoices(catalogs.data ?? [], channels.data ?? [])
                        .slice(1)
                        .map(choice => (
                          <option key={choice.value} value={choice.value}>
                            {choice.label}
                          </option>
                        ))}
                    </select>
                  )}
                </TableCell>
                <TableCell>
                  {!isKey && draft.link && (
                    <LinkEditor
                      draft={draft}
                      link={draft.link}
                      onChange={link => change({ ...draft, link })}
                    />
                  )}
                  {!isKey && attribute && takesValueMap(attribute) && (
                    <ValueMapEditor
                      draft={draft}
                      attribute={attribute}
                      samples={samples}
                      onChange={valueMap => {
                        const { value_map: _, ...rest } = draft;
                        change(valueMap ? { ...rest, value_map: valueMap } : rest);
                      }}
                    />
                  )}
                  {!isKey && attribute && takesReferenceSystem(attribute) && (
                    <IdentifierSystemSelect
                      aria-label={t('transfers.identifierSystemOfTheReferences', {
                        column: draft.column
                      })}
                      className={styles.select}
                      value={draft.reference_system ?? ''}
                      placeholder={t('transfers.recordIdsOrASystem')}
                      onChange={system => {
                        const { reference_system: _, ...rest } = draft;
                        change(system === '' ? rest : { ...rest, reference_system: system });
                      }}
                    />
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
};

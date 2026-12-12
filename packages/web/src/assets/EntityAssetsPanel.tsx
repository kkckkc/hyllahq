import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { AssetRole, EntityAsset } from '@hyllahq/api-types/assetLinksContract';
import type { EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import { Button } from '@hyllahq/components/Button';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useToast } from '@hyllahq/components/Toast';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { ancestorsOf, variantLabel } from '../catalog/variantTree';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { AddAssetsDialog, type AddMode } from './AddAssetsDialog';
import { assetFacts } from './assetFormat';
import { ChannelPreview } from './ChannelPreview';
import { LinkChannels } from './LinkChannels';
import { Preview, useFilePicker } from './AssetLibraryPage';
import {
  assetRolesQuery,
  entityAssetsQuery,
  useHideLink,
  useMoveLink,
  useReorderLinks,
  useUnlink
} from './entityAssetQueries';
import {
  type KindSection,
  type LinkState,
  movedWithinRole,
  rolesFor,
  sectionsOf,
  stateOf,
  summaryOf
} from './entityAssetGroups';
import { LocalisedMetadata } from './LocalisedMetadata';
import styles from './EntityAssetsPanel.module.css';

const STATE_NOTES: Partial<Record<LinkState, string>> = {
  outranked: 'Not used: a nearer level has its own',
  'hidden-here': 'Hidden on this level',
  'hidden-above': 'Hidden on a level above'
};

/** One linked asset: where it comes from, its role, and what can be done with it here. */
const Tile = ({
  item,
  items,
  roles,
  canEdit,
  readableLocales,
  levelName,
  entityId
}: {
  item: EntityAsset;
  items: readonly EntityAsset[];
  roles: readonly AssetRole[];
  canEdit: boolean;
  readableLocales: 'all' | readonly string[];
  levelName: (id: string) => string;
  entityId: string;
}) => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const move = useMoveLink(workspace, entityId);
  const unlink = useUnlink(workspace, entityId);
  const reorder = useReorderLinks(workspace, entityId);
  const hide = useHideLink(workspace, entityId);
  const state = stateOf(item);
  const role = roles.find(candidate => candidate.code === item.role);
  const choices = rolesFor(roles, item.asset.kind).map(choice => ({
    value: choice.code,
    label: choice.label
  }));
  const fail = (title: string) => (error: unknown) =>
    toasts.add({ title, description: errorMessage(error) });

  const step = (delta: -1 | 1) => {
    const links = movedWithinRole(items, item.id, delta);
    if (links) reorder.mutate({ role: item.role, links }, { onError: fail('Could not reorder') });
  };

  return (
    <li className={styles.tile} data-state={state}>
      <div className={styles.thumb}>
        <Preview asset={item.asset} size="card" />
        <span className={styles.role} data-single={role?.single === true}>
          {role?.label ?? item.role}
        </span>
      </div>
      <span className={styles.name} title={item.asset.name}>
        {item.asset.name}
      </span>
      <span className={styles.facts}>{assetFacts(item.asset)}</span>
      {item.inherited && <span className={styles.from}>↓ from {levelName(item.entity_id)}</span>}
      {STATE_NOTES[state] && <span className={styles.note}>{STATE_NOTES[state]}</span>}
      <LinkChannels item={item} entityId={entityId} canEdit={canEdit} />
      <LocalisedMetadata
        item={item}
        canEdit={canEdit}
        entityId={entityId}
        readableLocales={readableLocales}
      />
      {canEdit && (
        <div className={styles.actions}>
          {item.inherited ? (
            <Button
              size="sm"
              variant="outline"
              tone="neutral"
              // What a level above hides is shown again there, not here
              disabled={item.hidden_above || hide.isPending}
              onClick={() =>
                hide.mutate(
                  { link: item.id, hidden: !item.hidden_here },
                  { onError: fail('Could not change what is hidden') }
                )
              }
            >
              {item.hidden_above ? 'Hidden above' : item.hidden_here ? 'Show here' : 'Hide here'}
            </Button>
          ) : (
            <>
              <Select
                items={choices}
                value={item.role}
                onValueChange={value =>
                  move.mutate(
                    { link: item.id, role: String(value) },
                    { onError: fail('Could not change the role') }
                  )
                }
              >
                <SelectTrigger
                  size="sm"
                  className={styles.roleSelect}
                  aria-label={`Role of ${item.asset.name}`}
                />
                <SelectContent>
                  {choices.map(choice => (
                    <SelectItem key={choice.value} value={choice.value}>
                      {choice.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                size="sm"
                variant="ghost"
                tone="neutral"
                aria-label={`Move ${item.asset.name} earlier`}
                disabled={movedWithinRole(items, item.id, -1) === null || reorder.isPending}
                onClick={() => step(-1)}
              >
                <span aria-hidden="true">↑</span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                tone="neutral"
                aria-label={`Move ${item.asset.name} later`}
                disabled={movedWithinRole(items, item.id, 1) === null || reorder.isPending}
                onClick={() => step(1)}
              >
                <span aria-hidden="true">↓</span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                tone="danger"
                disabled={unlink.isPending}
                onClick={() =>
                  unlink.mutate(item.id, {
                    onSuccess: () => toasts.add({ title: `Unlinked ${item.asset.name}` }),
                    onError: fail('Could not unlink')
                  })
                }
              >
                Unlink
              </Button>
            </>
          )}
        </div>
      )}
    </li>
  );
};

const summaryText = (section: KindSection) => {
  const parts = [`${section.own.length} linked here`];
  if (section.inherited.length > 0) parts.push(`${section.inherited.length} inherited`);
  return parts.join(' · ');
};

const EMPTY_TEXT = {
  image: 'No images linked here or above.',
  video: 'No video linked here or above.',
  document: 'No documents linked here or above.'
} as const;

/** What the record has once inheritance, hiding and the one main image per level are applied. */
const Effective = ({ items, title }: { items: readonly EntityAsset[]; title: string }) => {
  const summary = summaryOf(items);
  return (
    <aside aria-label="Effective assets" className={styles.summaryPanel}>
      <h2 className={styles.summaryTitle}>What {title} has</h2>
      <div className={styles.summaryBlock}>
        <span className={styles.summaryLabel}>Images</span>
        {summary.images.length === 0 ? (
          <p className={styles.mainNote}>No images at any level.</p>
        ) : (
          <ul className={styles.strip}>
            {summary.images.slice(0, 9).map(image => (
              <li
                key={image.id}
                className={styles.stripItem}
                data-main={image === summary.main}
                title={image.asset.name}
              >
                <Preview asset={image.asset} size="card" />
              </li>
            ))}
          </ul>
        )}
        {summary.images.length > 0 && (
          <p className={styles.mainNote}>
            {summary.main
              ? `Main image: ${summary.main.asset.name}${summary.main.inherited ? ' (inherited)' : ''}.`
              : 'No main image.'}
          </p>
        )}
      </div>
      {(
        [
          ['Video', summary.videos],
          ['Documents', summary.documents]
        ] as const
      ).map(([label, entries]) => (
        <div key={label} className={styles.summaryBlock}>
          <span className={styles.summaryLabel}>{label}</span>
          {entries.length === 0 ? (
            <p className={styles.mainNote}>None at any level.</p>
          ) : (
            <ul className={styles.names}>
              {entries.map(entry => (
                <li key={entry.id}>{entry.asset.name}</li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </aside>
  );
};

/**
 * The Assets tab of a record: the assets linked on it and those it inherits, grouped as images,
 * video and documents. Links are made on this level; a level can hide what it inherits.
 */
export const EntityAssetsPanel = ({
  entityId,
  treeItems,
  attributes,
  canEdit,
  readableLocales
}: {
  entityId: string;
  treeItems: readonly EntityTreeItem[];
  attributes: readonly Attribute[];
  canEdit: boolean;
  readableLocales: 'all' | readonly string[];
}) => {
  const workspace = useWorkspaceId();
  const links = useQuery(entityAssetsQuery(workspace, entityId));
  const roles = useQuery(assetRolesQuery(workspace));
  const [adding, setAdding] = useState<{ mode: AddMode; files: File[] } | null>(null);
  const picker = useFilePicker(true, files => setAdding({ mode: 'upload', files }));

  const levelName = (id: string) => {
    const item = treeItems.find(candidate => candidate.id === id);
    if (!item) return 'This record';
    if (item.level === 0) return 'Model';
    return variantLabel(item, treeItems, attributes) || item.title || id;
  };
  // The levels a link can be made on: the record's ancestors, root first, and the record itself
  const levels = [
    ...ancestorsOf(treeItems, entityId)
      .reverse()
      .map(item => item.id),
    entityId
  ].map(id => ({ id, label: levelName(id) }));
  const here = levelName(entityId);
  const items = links.data ?? [];
  const roleList = roles.data ?? [];

  if (links.isPending || roles.isPending) return <div className={styles.panel}>Loading…</div>;
  const failure = links.error ?? roles.error;
  if (failure) {
    return (
      <div className={styles.panel}>
        <p className={styles.error} role="alert">
          {errorMessage(failure)}
        </p>
      </div>
    );
  }

  return (
    <div className={styles.panel}>
      <div className={styles.main}>
        <div className={styles.toolbar}>
          <p className={styles.scope}>
            Linking assets on <strong>{here}</strong>
            {levels.length > 1 && ' · assets on the levels above are inherited'}
          </p>
          {canEdit && (
            <>
              <Button
                variant="outline"
                tone="neutral"
                onClick={() => setAdding({ mode: 'library', files: [] })}
              >
                Link from library
              </Button>
              <Button onClick={picker.open}>Upload to {here}</Button>
              {picker.element}
            </>
          )}
        </div>
        {sectionsOf(items).map(section => (
          <section key={section.kind} aria-label={section.title} className={styles.section}>
            <div className={styles.sectionHead}>
              <h2 className={styles.sectionTitle}>{section.title}</h2>
              <span className={styles.summary}>{summaryText(section)}</span>
            </div>
            {section.own.length + section.inherited.length === 0 ? (
              <p className={styles.empty}>{EMPTY_TEXT[section.kind]}</p>
            ) : (
              <ul className={styles.grid}>
                {[...section.own, ...section.inherited].map(item => (
                  <Tile
                    key={item.id}
                    item={item}
                    items={items}
                    roles={roleList}
                    canEdit={canEdit}
                    readableLocales={readableLocales}
                    levelName={levelName}
                    entityId={entityId}
                  />
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
      <div className={styles.side}>
        <Effective items={items} title={here} />
        <ChannelPreview
          entityId={entityId}
          readableLocales={readableLocales}
          roleLabel={code => roleList.find(role => role.code === code)?.label ?? code}
        />
      </div>
      {adding && (
        <AddAssetsDialog
          mode={adding.mode}
          files={adding.files}
          levels={levels}
          roles={roleList}
          onClose={() => setAdding(null)}
        />
      )}
    </div>
  );
};

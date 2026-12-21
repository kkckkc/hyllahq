import { useStructuralEdits } from '../changes/structuralEdits';
import { rich } from '../i18n/rich';
import { t } from '../i18n/i18n';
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
import { damsQuery } from './damQueries';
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
  get outranked() {
    return t('assets.noteOutranked');
  },
  get 'hidden-here'() {
    return t('assets.noteHiddenHere');
  },
  get 'hidden-above'() {
    return t('assets.noteHiddenAbove');
  }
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
    if (links)
      reorder.mutate({ role: item.role, links }, { onError: fail(t('assets.couldNotReorder')) });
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
      {item.inherited && (
        <span className={styles.from}>
          {t('assets.from', { levelName: levelName(item.entity_id) })}
        </span>
      )}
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
                  { onError: fail(t('assets.couldNotChangeHidden')) }
                )
              }
            >
              {item.hidden_above
                ? t('assets.hiddenAbove')
                : item.hidden_here
                  ? t('assets.showHere')
                  : t('assets.hideHere')}
            </Button>
          ) : (
            <>
              <Select
                items={choices}
                value={item.role}
                onValueChange={value =>
                  move.mutate(
                    { link: item.id, role: String(value) },
                    { onError: fail(t('assets.couldNotChangeRole')) }
                  )
                }
              >
                <SelectTrigger
                  size="sm"
                  className={styles.roleSelect}
                  aria-label={t('assets.roleOf2', { name: item.asset.name })}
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
                aria-label={t('assets.moveEarlier', { name: item.asset.name })}
                disabled={movedWithinRole(items, item.id, -1) === null || reorder.isPending}
                onClick={() => step(-1)}
              >
                <span aria-hidden="true">↑</span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                tone="neutral"
                aria-label={t('assets.moveLater', { name: item.asset.name })}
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
                    onSuccess: () =>
                      toasts.add({ title: t('assets.unlinked', { name: item.asset.name }) }),
                    onError: fail(t('assets.couldNotUnlink'))
                  })
                }
              >
                {t('assets.unlink')}
              </Button>
            </>
          )}
        </div>
      )}
    </li>
  );
};

const summaryText = (section: KindSection) => {
  const parts = [t('assets.linkedHere', { count: section.own.length })];
  if (section.inherited.length > 0) {
    parts.push(t('assets.inheritedCount', { count: section.inherited.length }));
  }
  return parts.join(' · ');
};

const EMPTY_TEXT = {
  get image() {
    return t('assets.noImagesLinked');
  },
  get video() {
    return t('assets.noVideoLinked');
  },
  get document() {
    return t('assets.noDocumentsLinked');
  }
};

/** What the record has once inheritance, hiding and the one main image per level are applied. */
const Effective = ({ items, title }: { items: readonly EntityAsset[]; title: string }) => {
  const summary = summaryOf(items);
  return (
    <aside aria-label={t('assets.effectiveAssets')} className={styles.summaryPanel}>
      <h2 className={styles.summaryTitle}>{t('assets.whatHas', { title })}</h2>
      <div className={styles.summaryBlock}>
        <span className={styles.summaryLabel}>{t('assets.images')}</span>
        {summary.images.length === 0 ? (
          <p className={styles.mainNote}>{t('assets.noImagesAtAnyLevel')}</p>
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
              ? t(summary.main.inherited ? 'assets.mainImageInherited' : 'assets.mainImage', {
                  name: summary.main.asset.name
                })
              : t('assets.noMainImage')}
          </p>
        )}
      </div>
      {(
        [
          [t('common.video'), summary.videos],
          [t('common.documents'), summary.documents]
        ] as const
      ).map(([label, entries]) => (
        <div key={label} className={styles.summaryBlock}>
          <span className={styles.summaryLabel}>{label}</span>
          {entries.length === 0 ? (
            <p className={styles.mainNote}>{t('assets.noneAtAnyLevel')}</p>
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
  const hasDam = (useQuery({ ...damsQuery(workspace), enabled: canEdit }).data?.length ?? 0) > 0;
  const [adding, setAdding] = useState<{ mode: AddMode; files: File[] } | null>(null);
  const picker = useFilePicker(true, files => setAdding({ mode: 'upload', files }));

  const levelName = (id: string) => {
    const item = treeItems.find(candidate => candidate.id === id);
    if (!item) return t('assets.thisRecord');
    if (item.level === 0) return t('common.model');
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
  const structural = useStructuralEdits();
  const items = structural?.preview?.assets ?? links.data ?? [];
  const roleList = roles.data ?? [];

  if (links.isPending || roles.isPending)
    return <div className={styles.panel}>{t('common.loading')}</div>;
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
            {rich(t('assets.linkingAssetsOn'), { record: <strong>{here}</strong> })}
            {levels.length > 1 && t('assets.assetsOnTheLevelsAbove')}
          </p>
          {canEdit && (
            <>
              <Button
                variant="outline"
                tone="neutral"
                onClick={() => setAdding({ mode: 'library', files: [] })}
              >
                {t('assets.linkFromLibrary')}
              </Button>
              {hasDam && (
                <Button
                  variant="outline"
                  tone="neutral"
                  onClick={() => setAdding({ mode: 'dam', files: [] })}
                >
                  {t('assets.linkFromDam')}
                </Button>
              )}
              <Button onClick={picker.open}>{t('assets.uploadTo', { here })}</Button>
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

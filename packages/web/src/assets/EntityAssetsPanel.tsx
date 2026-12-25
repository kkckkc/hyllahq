import { useStructuralEdits } from '../changes/structuralEdits';
import { t } from '../i18n/i18n';
import { narrowRoles, type TypeAssetRoles } from '@hyllahq/api-types/allowedAssetRoles';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { AssetRole, EntityAsset } from '@hyllahq/api-types/assetLinksContract';
import type { EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import { Button } from '@hyllahq/components/Button';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useToast } from '@hyllahq/components/Toast';
import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useMustPropose } from '../auth/workspaceAccess';
import { ancestorsOf, variantLabel } from '../catalog/variantTree';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { AddAssetsDialog, type AddMode } from './AddAssetsDialog';
import { channelsQuery } from '../channels/channelQueries';
import { damsQuery } from './damQueries';
import { assetFacts, LICENCE_LABELS, rightsBadge, typeLabel } from './assetFormat';
import { ChannelPreview } from './ChannelPreview';
import { channelsText, ChannelsDialog } from './LinkChannels';
import { Preview } from './AssetLibraryPage';
import { useFilePicker } from './useFilePicker';
import { invalidateAssetData } from './assetCache';
import { useReplaceAssetFile } from './assetQueries';
import { ReplaceAssetDialog } from './ReplaceAssetDialog';
import { type ReplaceScope, replaceScope } from './replaceScope';
import {
  assetRolesQuery,
  assetUsageQuery,
  entityAssetsQuery,
  useHideLink,
  useMoveLink,
  useReplaceOnRecord,
  useUnlink
} from './entityAssetQueries';
import {
  type KindSection,
  type LinkState,
  rolesFor,
  sectionsOf,
  stateOf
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

/** Hides an inherited link on this level, or shows it again. */
const HideToggle = ({ item, entityId }: { item: EntityAsset; entityId: string }) => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const hide = useHideLink(workspace, entityId);
  return (
    <Button
      size="sm"
      variant="ghost"
      tone="neutral"
      // What a level above hides is shown again there, not here
      disabled={item.hidden_above || hide.isPending}
      onClick={() =>
        hide.mutate(
          { link: item.id, hidden: !item.hidden_here },
          {
            onError: error =>
              toasts.add({
                title: t('assets.couldNotChangeHidden'),
                description: errorMessage(error)
              })
          }
        )
      }
    >
      {item.hidden_above
        ? t('assets.hiddenAbove')
        : item.hidden_here
          ? t('assets.showHere')
          : t('assets.hideHere')}
    </Button>
  );
};

/** One linked asset in the grid: select it to see its details beside the grid. */
const Tile = ({
  item,
  roles,
  canEdit,
  selected,
  onSelect,
  levelName,
  channelLabel,
  entityId
}: {
  item: EntityAsset;
  roles: readonly AssetRole[];
  canEdit: boolean;
  selected: boolean;
  onSelect: () => void;
  levelName: (id: string) => string;
  channelLabel: (code: string) => string;
  entityId: string;
}) => {
  const state = stateOf(item);
  const role = roles.find(candidate => candidate.code === item.role);
  // An unknown licence is already told by the licence row, so only expiry is flagged here
  const badge = rightsBadge(item.asset);
  const rights = badge?.status === 'unknown' ? null : badge;
  return (
    <li className={styles.tile} data-state={state} data-selected={selected}>
      <button
        type="button"
        className={styles.tileButton}
        aria-pressed={selected}
        aria-label={item.asset.name}
        onClick={onSelect}
      >
        <span className={styles.thumb}>
          <Preview asset={item.asset} size="card" />
          <span className={styles.role} data-single={role?.single === true}>
            {role?.label ?? item.role}
          </span>
          {item.channels.length > 0 && (
            <span className={styles.scoped}>
              {t('assets.channelsOnly', { channels: item.channels.map(channelLabel).join(', ') })}
            </span>
          )}
          {!item.allowed && (
            <span className={styles.flag} title={t('assets.roleNotAccepted')}>
              !
            </span>
          )}
          {item.allowed && rights && !item.inherited && (
            <span className={styles.flag} title={rights.text} data-status={rights.status}>
              !
            </span>
          )}
        </span>
        <span className={styles.name} title={item.asset.name}>
          {item.asset.name}
        </span>
      </button>
      {item.inherited ? (
        <span className={styles.inheritedRow}>
          <span className={styles.from}>
            {t('assets.from', { levelName: levelName(item.entity_id) })}
          </span>
          {canEdit && <HideToggle item={item} entityId={entityId} />}
        </span>
      ) : (
        <span className={styles.facts}>{assetFacts(item.asset)}</span>
      )}
    </li>
  );
};

const KIND_NOUNS = {
  image: () => t('assets.images').toLowerCase(),
  video: () => t('common.video').toLowerCase(),
  document: () => t('common.documents').toLowerCase()
};

/** What one asset is on this record, and what can be done with it here. */
const Details = ({
  item,
  roles,
  acceptedRoles,
  canEdit,
  readableLocales,
  levelName,
  channelLabel,
  channelCount,
  locale,
  entityId,
  onReplaced
}: {
  item: EntityAsset;
  roles: readonly AssetRole[];
  /** The roles the link can move to. */
  acceptedRoles: readonly AssetRole[];
  canEdit: boolean;
  readableLocales: 'all' | readonly string[];
  levelName: (id: string) => string;
  channelLabel: (code: string) => string;
  channelCount: number;
  locale: string | null;
  entityId: string;
  /** The link that has the new file, once it is replaced on this record only. */
  onReplaced: (link: string) => void;
}) => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const [limiting, setLimiting] = useState(false);
  const queryClient = useQueryClient();
  const replace = useReplaceAssetFile(workspace);
  const replaceHere = useReplaceOnRecord(workspace, entityId);
  const structural = useStructuralEdits();
  const mustPropose = useMustPropose().all;
  const [checking, setChecking] = useState(false);
  // The item is kept with the file, as another one may be selected before the question shows
  const [asking, setAsking] = useState<{
    item: EntityAsset;
    file: File;
    scope: ReplaceScope;
  } | null>(null);
  /** Unsaved changes show the assets as they were previewed, which is before the new file. */
  const refreshPreview = () => {
    const changes = structural?.changes ?? [];
    if (changes.length > 0) structural?.refresh(changes).catch(() => undefined);
  };
  // The file is the asset's, so every link of it shows the new one
  const replaceEverywhere = (
    { asset }: EntityAsset,
    file: File,
    onError?: (error: unknown) => void
  ) =>
    replace.mutate(
      { id: asset.id, file },
      {
        onSuccess: () => {
          setAsking(null);
          void invalidateAssetData(queryClient, workspace);
          refreshPreview();
          toasts.add({ title: t('assets.replacedTheFileOf', { asset: asset.name }) });
        },
        onError
      }
    );
  const replaceOnlyHere = ({ id, asset }: EntityAsset, file: File) =>
    replaceHere.mutate(
      { link: id, file },
      {
        onSuccess: ({ link_id }) => {
          setAsking(null);
          refreshPreview();
          onReplaced(link_id);
          toasts.add({ title: t('assets.replacedOnThisRecord', { asset: asset.name }) });
        }
      }
    );
  const picker = useFilePicker(false, async ([file]) => {
    if (file === undefined) return;
    setChecking(true);
    // The dialog shows the error of its own attempts only
    replace.reset();
    replaceHere.reset();
    try {
      // Read now, as another user may have linked the asset since the tab was opened
      const usage = await queryClient.fetchQuery({
        ...assetUsageQuery(workspace, item.asset.id),
        staleTime: 0
      });
      const scope = replaceScope({
        item,
        usage,
        changes: structural?.changes ?? [],
        mustPropose
      });
      if (scope.ask) setAsking({ item, file, scope });
      else replaceEverywhere(item, file, fail(t('assets.couldNotReplaceTheFile')));
    } catch (error) {
      fail(t('assets.couldNotReplaceTheFile'))(error);
    } finally {
      setChecking(false);
    }
  });
  const replacing = checking || replace.isPending || replaceHere.isPending;
  const replaceError = replace.error ?? replaceHere.error;
  const move = useMoveLink(workspace, entityId);
  const unlink = useUnlink(workspace, entityId);
  const state = stateOf(item);
  const role = roles.find(candidate => candidate.code === item.role);
  // An unknown licence is already told by the licence row, so only expiry is flagged here
  const badge = rightsBadge(item.asset);
  const rights = badge?.status === 'unknown' ? null : badge;
  const choices = rolesFor(acceptedRoles, item.asset.kind).map(choice => ({
    value: choice.code,
    label: choice.label
  }));
  const fail = (title: string) => (error: unknown) =>
    toasts.add({ title, description: errorMessage(error) });

  return (
    <aside aria-label={t('assets.assetDetails')} className={styles.details}>
      <div className={styles.detailPreview}>
        <Preview asset={item.asset} size="card" />
      </div>
      <div className={styles.detailHead}>
        <h2 className={styles.detailName}>{item.asset.name}</h2>
        <span className={styles.facts}>{assetFacts(item.asset)}</span>
      </div>
      <dl className={styles.facts2}>
        <dt>{t('common.type')}</dt>
        <dd>{typeLabel(item.asset.content_type)}</dd>
        <dt>{t('assets.linkedOn')}</dt>
        <dd>{levelName(item.entity_id)}</dd>
        <dt>{t('common.role')}</dt>
        <dd>
          {canEdit && !item.inherited ? (
            <Select
              // With the role it has, which can be one that is no longer accepted
              items={[{ value: item.role, label: role?.label ?? item.role }, ...choices]}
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
          ) : (
            (role?.label ?? item.role)
          )}
        </dd>
        <dt>{t('common.channels')}</dt>
        <dd>
          {item.channels.length === 0
            ? t('assets.allChannelsThatTake', { kind: KIND_NOUNS[item.asset.kind]() })
            : t('assets.channelsOnly', { channels: channelsText(item, channelLabel) })}
        </dd>
        <dt>{t('assets.licence')}</dt>
        <dd>{LICENCE_LABELS[item.asset.licence]}</dd>
      </dl>
      {item.inherited && (
        <p className={styles.detailNote}>
          {t('assets.inheritedFrom', { levelName: levelName(item.entity_id) })}
          {STATE_NOTES[state] ? ` ${STATE_NOTES[state]}` : ''}
        </p>
      )}
      {!item.inherited && STATE_NOTES[state] && (
        <p className={styles.detailNote}>{STATE_NOTES[state]}</p>
      )}
      {!item.allowed && (
        <p className={styles.detailAlert} role="alert">
          {item.inherited
            ? t('assets.roleNoLongerAcceptedAbove')
            : t('assets.roleNoLongerAccepted')}
        </p>
      )}
      {rights && !item.inherited && (
        <p className={styles.detailAlert} role="alert" data-status={rights.status}>
          {rights.text}
        </p>
      )}
      <LocalisedMetadata
        item={item}
        canEdit={canEdit}
        entityId={entityId}
        readableLocales={readableLocales}
        locale={locale}
      />
      {canEdit && (
        <div className={styles.actions}>
          <Button
            size="sm"
            variant="outline"
            tone="neutral"
            nativeButton={false}
            render={
              <Link
                to="/$workspace/assets"
                params={{ workspace }}
                search={{ q: item.asset.name }}
              />
            }
          >
            {t('assets.open')}
          </Button>
          {!item.asset.dam && (
            <Button
              size="sm"
              variant="outline"
              tone="neutral"
              disabled={replacing}
              onClick={picker.open}
            >
              {replacing ? t('assets.replacing') : t('assets.replace')}
            </Button>
          )}
          {picker.element}
          {item.inherited ? (
            <HideToggle item={item} entityId={entityId} />
          ) : (
            <>
              {(channelCount > 1 || item.channels.length > 0) && (
                <Button
                  size="sm"
                  variant="outline"
                  tone="neutral"
                  onClick={() => setLimiting(true)}
                >
                  {t('assets.limitToChannel')}
                </Button>
              )}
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
      {asking && (
        <ReplaceAssetDialog
          name={asking.item.asset.name}
          file={asking.file.name}
          scope={asking.scope}
          from={asking.item.inherited ? levelName(asking.item.entity_id) : null}
          error={replaceError ? errorMessage(replaceError) : undefined}
          pending={replacing}
          onOnlyHere={() => {
            replace.reset();
            replaceOnlyHere(asking.item, asking.file);
          }}
          onEverywhere={() => {
            replaceHere.reset();
            replaceEverywhere(asking.item, asking.file);
          }}
          onClose={() => {
            setAsking(null);
            replace.reset();
            replaceHere.reset();
          }}
        />
      )}
      {limiting && (
        <ChannelsDialog item={item} entityId={entityId} onClose={() => setLimiting(false)} />
      )}
    </aside>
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

/**
 * The Assets tab of a record: the assets linked on it and those it inherits, grouped as images,
 * video and documents. Links are made on this level; a level can hide what it inherits.
 */
export const EntityAssetsPanel = ({
  entityId,
  entityTypeId,
  typeAssetRoles,
  treeItems,
  attributes,
  canEdit,
  readableLocales,
  channel,
  locale
}: {
  entityId: string;
  entityTypeId: string;
  /** The roles that records of the type accept. */
  typeAssetRoles: TypeAssetRoles;
  treeItems: readonly EntityTreeItem[];
  attributes: readonly Attribute[];
  canEdit: boolean;
  readableLocales: 'all' | readonly string[];
  /** The channel and locale chosen at the top of the record, for what shoppers see. */
  channel: string | undefined;
  locale: string | null;
}) => {
  const workspace = useWorkspaceId();
  const links = useQuery(entityAssetsQuery(workspace, entityId));
  const roles = useQuery(assetRolesQuery(workspace));
  const hasDam = (useQuery({ ...damsQuery(workspace), enabled: canEdit }).data?.length ?? 0) > 0;
  const [adding, setAdding] = useState<{ mode: AddMode; files: File[] } | null>(null);
  const picker = useFilePicker(true, files => setAdding({ mode: 'upload', files }));
  const channels = useQuery(channelsQuery(workspace));
  const [selectedId, setSelectedId] = useState<string | null>(null);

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
  const acceptedRoles = narrowRoles(roleList, typeAssetRoles);
  const acceptsNone = roles.data !== undefined && acceptedRoles.length === 0;
  const channelLabel = (code: string) =>
    channels.data?.find(channel => channel.code === code)?.label ?? code;
  const sections = sectionsOf(items);
  // The asset shown in the sidebar: the one picked, else the first in the grid
  const selected =
    items.find(item => item.id === selectedId) ??
    sections.flatMap(section => [...section.own, ...section.inherited])[0];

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
    <div className={styles.root}>
      <div className={styles.bar}>
        <span>{levels.length > 1 && t('assets.assetsOnTheLevelsAbove')}</span>
        {acceptsNone && (
          <span>
            {t('assets.typeAcceptsNoAssets')}{' '}
            <Link to="/$workspace/entity-types/$entityTypeId" params={{ workspace, entityTypeId }}>
              {t('assets.openEntityType')}
            </Link>
          </span>
        )}
        <span className={styles.spacer} />
        {canEdit && (
          <>
            <Button
              variant="outline"
              tone="neutral"
              disabled={acceptsNone}
              onClick={() => setAdding({ mode: 'library', files: [] })}
            >
              {t('assets.linkFromLibrary')}
            </Button>
            {hasDam && (
              <Button
                variant="outline"
                tone="neutral"
                disabled={acceptsNone}
                onClick={() => setAdding({ mode: 'dam', files: [] })}
              >
                {t('assets.linkFromDam')}
              </Button>
            )}
            <Button disabled={acceptsNone} onClick={picker.open}>
              {t('assets.uploadTo', { here })}
            </Button>
            {picker.element}
          </>
        )}
      </div>
      <div className={styles.panel}>
        <div className={styles.main}>
          {sections.map(section => (
            <section key={section.kind} aria-label={section.title} className={styles.section}>
              <div className={styles.sectionHead}>
                <h2 className={styles.sectionTitle}>{section.title}</h2>
                <span className={styles.summary}>{summaryText(section)}</span>
              </div>
              {section.own.length + section.inherited.length === 0 && (
                <p className={styles.sectionEmpty}>{EMPTY_TEXT[section.kind]}</p>
              )}
              <ul className={styles.grid} data-kind={section.kind}>
                {[...section.own, ...section.inherited].map(item => (
                  <Tile
                    key={item.id}
                    item={item}
                    roles={roleList}
                    canEdit={canEdit}
                    selected={item.id === selected?.id}
                    onSelect={() => setSelectedId(item.id)}
                    levelName={levelName}
                    channelLabel={channelLabel}
                    entityId={entityId}
                  />
                ))}
              </ul>
            </section>
          ))}
          <ChannelPreview
            entityId={entityId}
            channelCode={channel}
            localeCode={locale}
            readableLocales={readableLocales}
            roleLabel={code => roleList.find(role => role.code === code)?.label ?? code}
          />
        </div>
        {selected && (
          <Details
            item={selected}
            roles={roleList}
            acceptedRoles={acceptedRoles}
            canEdit={canEdit}
            readableLocales={readableLocales}
            levelName={levelName}
            channelLabel={channelLabel}
            channelCount={channels.data?.length ?? 0}
            locale={locale}
            entityId={entityId}
            onReplaced={setSelectedId}
          />
        )}
        {adding && (
          <AddAssetsDialog
            mode={adding.mode}
            files={adding.files}
            levels={levels}
            roles={acceptedRoles}
            onClose={() => setAdding(null)}
          />
        )}
      </div>
    </div>
  );
};

import type {
  PublicationMappings,
  WorkspaceSubscription
} from '@hyllahq/api-types/workspacePublicationsContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { channelsQuery } from '../channels/channelQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { mappingsToSave } from './publicationFormat';
import { publicationsKey } from './publicationQueries';
import styles from './SharedWorkspaces.module.css';

type Kind = keyof PublicationMappings;
type Named = { code: string; label: string };

/** One select for each thing upstream, choosing what of this workspace it goes into. */
const Mappings = ({
  legend,
  offered,
  own,
  chosen,
  onChange
}: {
  legend: string;
  offered: readonly Named[];
  own: readonly Named[];
  chosen: ReadonlyMap<string, string>;
  onChange: (source: string, target: string) => void;
}) => {
  const id = useId();
  if (offered.length === 0) return null;
  const taken = new Set(offered.map(item => chosen.get(item.code)));
  return (
    <fieldset className={styles.mappings}>
      <legend>{legend}</legend>
      {offered.map(item => {
        const target = chosen.get(item.code) ?? '';
        return (
          <div key={item.code}>
            <label htmlFor={`${id}-${item.code}`}>{item.label}</label>
            <select
              id={`${id}-${item.code}`}
              className={styles.select}
              value={own.some(one => one.code === target) ? target : ''}
              onChange={event => onChange(item.code, event.target.value)}
            >
              <option value="">{t('workspacePublications.doNotReceive')}</option>
              {own.map(one => (
                <option
                  key={one.code}
                  value={one.code}
                  disabled={one.code !== target && taken.has(one.code)}
                >
                  {one.label}
                </option>
              ))}
            </select>
          </div>
        );
      })}
    </fieldset>
  );
};

/** Chooses which trees, channels and catalogs of a publisher are received, and into which here. */
export const MappingDialog = ({
  subscription: { id, source_workspace, offered, mappings },
  onClose
}: {
  subscription: WorkspaceSubscription;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const trees = useQuery(categoryTreesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const [chosen, setChosen] = useState(() => {
    const of = (kind: Kind) => new Map(mappings[kind].map(one => [one.source, one.target]));
    return {
      category_trees: of('category_trees'),
      channels: of('channels'),
      catalogs: of('catalogs')
    };
  });
  const own = {
    category_trees: trees.data,
    channels: channels.data,
    catalogs: catalogs.data
  };
  const loaded = trees.data && channels.data && catalogs.data;

  const save = useMutation({
    mutationFn: () => {
      const of = (kind: Kind) => mappingsToSave(offered[kind], chosen[kind], own[kind] ?? []);
      return api.subscriptions.setMappings({
        workspace,
        id,
        category_trees: of('category_trees'),
        channels: of('channels'),
        catalogs: of('catalogs')
      });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: publicationsKey(workspace) });
      onClose();
    }
  });
  const error = trees.error ?? channels.error ?? catalogs.error ?? save.error;
  const field = (kind: Kind, legend: string) => (
    <Mappings
      legend={legend}
      offered={offered[kind]}
      own={own[kind] ?? []}
      chosen={chosen[kind]}
      onChange={(source, target) =>
        setChosen(current => ({
          ...current,
          [kind]: new Map(current[kind]).set(source, target)
        }))
      }
    />
  );

  return (
    <Dialog open onOpenChange={open => !open && !save.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('workspacePublications.mappingTitle', { workspace: source_workspace.name })}
          </DialogTitle>
          <DialogDescription>{t('workspacePublications.mappingHelp')}</DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <DialogBody>
            {error && (
              <p className={styles.error} role="alert">
                {errorMessage(error)}
              </p>
            )}
            {field('category_trees', t('workspacePublications.mapTrees'))}
            {field('channels', t('workspacePublications.mapChannels'))}
            {field('catalogs', t('workspacePublications.mapCatalogs'))}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={!loaded || save.isPending}>
              {t('workspacePublications.saveMappings')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

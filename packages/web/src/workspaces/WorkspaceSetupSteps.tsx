import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { AttributeGroupDialog } from '../attributes/AttributeGroupDialog';
import { attributeGroupsQuery, errorMessage } from '../attributes/attributeQueries';
import { authConfigQuery } from '../auth/session';
import { useCanSomewhere } from '../auth/workspaceAccess';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { ChannelDialog } from '../channels/ChannelDialog';
import { channelsQuery } from '../channels/channelQueries';
import { EntityTypeDialog } from '../entities/EntityTypeDialog';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { roleLabel } from '../i18n/labels';
import { localesQuery } from '../locales/localeQueries';
import { InviteDialog } from '../members/InviteDialog';
import { InvitesSection } from '../members/InvitesSection';
import { rolesQuery } from '../members/roleQueries';
import { SuggestModelContent } from '../modelProposals/SuggestModelPage';
import { useWorkspaceId } from './currentWorkspace';
import styles from './WorkspaceSetupPage.module.css';

export const ErpSetupStep = () => {
  const workspace = useWorkspaceId();
  const canImport = useCanSomewhere('data.edit');
  const types = useQuery(entityTypesQuery(workspace));
  return (
    <div className={styles.stepContent}>
      <p>{t('workspaces.erpHelp')}</p>
      <SuggestModelContent setup />
      {canImport && (types.data?.length ?? 0) > 0 && (
        <Link to="/$workspace/import" params={{ workspace }}>
          {t('workspaces.openRecordImport')}
        </Link>
      )}
    </div>
  );
};

export const ModelSetupStep = () => {
  const workspace = useWorkspaceId();
  const types = useQuery(entityTypesQuery(workspace));
  const groups = useQuery(attributeGroupsQuery(workspace));
  const [addingType, setAddingType] = useState(false);
  const [groupDialog, setGroupDialog] = useState<{ group: AttributeGroup | null } | null>(null);
  const error = types.error ?? groups.error;

  return (
    <div className={styles.stepContent}>
      <p>{t('workspaces.modelHelp')}</p>
      {error && <p role="alert">{errorMessage(error)}</p>}
      <section className={styles.section}>
        <h3>{t('common.entityTypes')}</h3>
        <ul className={styles.items}>
          {types.data?.map(type => (
            <li key={type.id}>
              <Link
                to="/$workspace/entity-types/$entityTypeId"
                params={{ workspace, entityTypeId: type.id }}
              >
                {type.label}
              </Link>
              <code>{type.code}</code>
            </li>
          ))}
        </ul>
        <Button variant="outline" onClick={() => setAddingType(true)}>
          {t('entities.newEntityType')}
        </Button>
      </section>
      <section className={styles.section}>
        <h3>{t('common.attributeGroups')}</h3>
        <ul className={styles.items}>
          {groups.data?.map(group => (
            <li key={group.id}>
              <span>{group.label}</span>
              {group.scope.kind !== 'plugin' && (
                <Button variant="ghost" onClick={() => setGroupDialog({ group })}>
                  {t('common.edit')}
                </Button>
              )}
            </li>
          ))}
        </ul>
        <div className={styles.actions}>
          <Button variant="outline" onClick={() => setGroupDialog({ group: null })}>
            {t('attributes.newAttributeGroup')}
          </Button>
          <Link to="/$workspace/attributes" params={{ workspace }}>
            {t('common.attributes')}
          </Link>
        </div>
      </section>
      {addingType && <EntityTypeDialog onClose={() => setAddingType(false)} />}
      {groupDialog && (
        <AttributeGroupDialog group={groupDialog.group} onClose={() => setGroupDialog(null)} />
      )}
    </div>
  );
};

export const ChannelsSetupStep = () => {
  const workspace = useWorkspaceId();
  const channels = useQuery(channelsQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const trees = useQuery(categoryTreesQuery(workspace));
  const [dialog, setDialog] = useState<{ channel: Channel | null } | null>(null);
  const error = channels.error ?? locales.error ?? catalogs.error ?? trees.error;
  const ready =
    locales.data !== undefined && catalogs.data !== undefined && trees.data !== undefined;
  return (
    <div className={styles.stepContent}>
      <p>{t('channels.aChannelIsAPlace')}</p>
      {error && <p role="alert">{errorMessage(error)}</p>}
      <ul className={styles.items}>
        {channels.data?.map(channel => (
          <li key={channel.code}>
            <span>
              {channel.label} {channel.locale_codes.join(', ')}
            </span>
            <Button disabled={!ready} variant="ghost" onClick={() => setDialog({ channel })}>
              {t('common.edit')}
            </Button>
          </li>
        ))}
      </ul>
      <div className={styles.actions}>
        <Button disabled={!ready} onClick={() => setDialog({ channel: null })}>
          {t('channels.newChannel')}
        </Button>
        <Link to="/$workspace/channels" params={{ workspace }} search={{}}>
          {t('workspaces.manageChannels')}
        </Link>
      </div>
      {dialog && ready && (
        <ChannelDialog
          channel={dialog.channel}
          locales={locales.data}
          catalogs={catalogs.data}
          trees={trees.data}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
};

export const InvitationsSetupStep = () => {
  const workspace = useWorkspaceId();
  const config = useQuery(authConfigQuery);
  const roles = useQuery(rolesQuery(workspace));
  const [inviting, setInviting] = useState(false);
  const error = config.error ?? roles.error;

  return (
    <div className={styles.stepContent}>
      <p>{t('workspaces.invitationsHelp')}</p>
      {error && <p role="alert">{errorMessage(error)}</p>}
      {config.data?.email_enabled === false && <p>{t('suppliers.emailNotSetUp')}</p>}
      <div className={styles.actions}>
        {config.data?.email_enabled && (
          <Button onClick={() => setInviting(true)}>{t('members.inviteByEmail')}</Button>
        )}
        <Link to="/$workspace/settings/members" params={{ workspace }}>
          {t('common.membersRoles')}
        </Link>
      </div>
      <InvitesSection
        roleName={id => {
          const role = roles.data?.find(candidate => candidate.id === id);
          return role ? roleLabel(role) : id;
        }}
      />
      {inviting && <InviteDialog onClose={() => setInviting(false)} />}
    </div>
  );
};

import type { Catalog, CatalogCriterion } from '@hyllahq/api-types/catalogsContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import { useQuery } from '@tanstack/react-query';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { catalogCriteriaOf } from '../catalogs/catalogDraft';
import { TypedProblems } from '../catalogs/CatalogProblems';
import { TypedConditions } from '../catalogs/TypedConditions';
import styles from '../categories/CategoryDialog.module.css';
import { KindPicker } from '../categories/KindPicker';
import { newRuleDraft, type RuleDraft } from '../categories/ruleDraft';
import { criteriaWords } from '../criteria/criteriaWords';
import { useCriteriaNames } from '../criteria/useCriteriaNames';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { channelCriteriaPreviewQuery, channelProblemsQuery } from './channelQueries';

/** The conditions of a channel while they are edited. */
export type ChannelConditionsDraft = {
  narrowed: boolean;
  /** Null until there is a type to start with */
  drafts: RuleDraft[] | null;
};

/** Chooses whether a channel sends its whole catalog or only what meets conditions. */
export const ChannelConditionsField = ({
  value,
  catalog,
  onChange
}: {
  value: ChannelConditionsDraft;
  /** The catalog chosen for the channel; undefined for the whole workspace */
  catalog: Catalog | undefined;
  onChange: (value: ChannelConditionsDraft) => void;
}) => {
  const types = useQuery(entityTypesQuery(useWorkspaceId())).data;
  return (
    <>
      <KindPicker
        kind={value.narrowed ? 'smart' : 'manual'}
        texts={{
          heading: t('channels.whatItSends'),
          name: t('channels.whatItSends'),
          manual: { title: t('channels.sendsAll'), text: t('channels.sendsAllText') },
          smart: { title: t('channels.sendsMatching'), text: t('channels.sendsMatchingText') }
        }}
        onChange={kind =>
          onChange({
            narrowed: kind === 'smart',
            drafts: value.drafts ?? (types?.[0] ? [newRuleDraft(types[0].id)] : null)
          })
        }
      />
      {value.narrowed && value.drafts && (
        <Conditions
          drafts={value.drafts}
          catalog={catalog}
          onChange={drafts => onChange({ narrowed: true, drafts })}
        />
      )}
    </>
  );
};

const Conditions = ({
  drafts,
  catalog,
  onChange
}: {
  drafts: RuleDraft[];
  catalog: Catalog | undefined;
  onChange: (drafts: RuleDraft[]) => void;
}) => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace)).data ?? [];
  const criteria = catalogCriteriaOf(drafts, attributes);
  const preview = useQuery(channelCriteriaPreviewQuery(workspace, catalog?.code ?? null, criteria));
  const counts = preview.data && {
    matching: preview.data.matching,
    count: preview.data.in_catalog
  };
  return (
    <>
      <TypedConditions
        drafts={drafts}
        found={preview.data?.types}
        hint={t('channels.otherTypesSent')}
        onChange={onChange}
      />
      {preview.error ? (
        <p role="alert">{errorMessage(preview.error)}</p>
      ) : (
        <p role="status" className={styles.muted}>
          {counts === undefined
            ? t('common.loading')
            : catalog
              ? t('channels.matchInCatalog', { ...counts, catalog: catalog.label })
              : t('channels.matchInWorkspace', counts)}
        </p>
      )}
      <p className={styles.muted}>{t('channels.narrowingRemoves')}</p>
    </>
  );
};

const Narrowed = ({ criterion }: { criterion: CatalogCriterion }) => (
  <div>
    {t('channels.narrowedTo', {
      criteria: criteriaWords(criterion, useCriteriaNames(criterion)).join(' · ')
    })}
  </div>
);

/** What the conditions of a channel narrow it to, in words; nothing for one without any. */
export const NarrowedTo = ({ channel }: { channel: Channel }) =>
  (channel.criteria ?? []).map(criterion => (
    <Narrowed key={criterion.entity_type_id} criterion={criterion} />
  ));

/** Why conditions of a channel cannot be used, while it sends what matched last. */
export const ChannelProblems = ({ channel }: { channel: Channel }) => (
  <TypedProblems
    criteria={channel.criteria}
    problems={useQuery(channelProblemsQuery(channel, useWorkspaceId())).data ?? []}
    intro={t('channels.conditionsBroken')}
  />
);

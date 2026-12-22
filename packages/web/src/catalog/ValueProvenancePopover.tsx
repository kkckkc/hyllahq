import { scopeId } from './contentScope';
import { t } from '../i18n/i18n';
import type { ResolvedValue, ValueProvenance } from '@hyllahq/api-types/valuesContract';
import { isAiSource, isTranslationSource, UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import { Button } from '@hyllahq/components/Button';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@hyllahq/components/Popover';
import { useToast } from '@hyllahq/components/Toast';
import { useQuery } from '@tanstack/react-query';
import { rulesQuery } from '../rules/ruleQueries';
import { Link } from '@tanstack/react-router';
import { recordProposalsQuery } from '../ai/aiQueries';
import { ModelInput } from '../ai/ModelInput';
import { SourceNote } from '../ai/SourceNote';
import { errorMessage } from '../attributes/attributeQueries';
import { resolutionActions, resolvedMessage } from '../conflicts/conflictFormat';
import { useResolveConflict } from '../conflicts/conflictQueries';
import styles from './EntityDetailPage.module.css';
import { displayValue } from './levelAttributes';
import { describeProvenance } from './valueProvenance';
import { precedenceNotes } from './valueOwnership';
import { useId } from 'react';
import { ReturnedTranslation } from '../translations/ReturnedTranslation';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The names of the workspace's rules by code, for values that rules wrote. */
export const useRuleNames = () => {
  const workspace = useWorkspaceId();
  const rules = useQuery(rulesQuery(workspace));
  return new Map(rules.data?.map(rule => [rule.code, rule.name]));
};

const ProvenanceDetails = ({ provenance }: { provenance: ValueProvenance }) => {
  const workspace = useWorkspaceId();
  const details = describeProvenance(provenance, new Date(), useRuleNames());
  // The job and reference of a translation are those of its service, shown with it
  const translated = isTranslationSource(provenance.source);
  return (
    <dl className={styles.provenance}>
      <dt>{t('common.source')}</dt>
      <dd>{details.source}</dd>
      <dt>{t('catalog.by2')}</dt>
      <dd>{details.writer}</dd>
      <dt>{t('common.when')}</dt>
      <dd title={details.at}>{details.when}</dd>
      {details.job && !translated && (
        <>
          <dt>{t('common.job')}</dt>
          <dd>
            <Link to="/$workspace/jobs" params={{ workspace }} search={{ run: details.job }}>
              {t('common.viewImport')}
            </Link>
          </dd>
        </>
      )}
      {details.rawRef && !translated && (
        <>
          <dt>{isAiSource(provenance.source) ? t('ai.model') : t('catalog.readFrom')}</dt>
          <dd>{details.rawRef}</dd>
        </>
      )}
    </dl>
  );
};

/** What the model was given for a value a person accepted, from the proposal it came from. */
const AcceptedInput = ({
  resolved
}: {
  resolved: Pick<ResolvedValue, 'from' | 'attribute_id'>;
}) => {
  const workspace = useWorkspaceId();
  const { entity_id, locale, source } = resolved.from;
  const accepted = useQuery(
    recordProposalsQuery(workspace, entity_id, 'accepted', resolved.attribute_id)
  );
  // Newest first, so the first is the one the value came from
  const proposal = accepted.data?.items.find(
    item =>
      item.locale === locale &&
      scopeId(item) === scopeId(resolved.from) &&
      `ai:${item.provider}` === source
  );
  return proposal ? (
    <>
      {proposal.source && <SourceNote source={proposal.source} />}
      <ModelInput input={proposal.input} />
    </>
  ) : null;
};

/**
 * Why the value shown won: the precedence that applied, where it is set, and what happened to
 * each value resolution looked at. Values that lost are kept, so they are all listed.
 */
export const WhyThisValue = ({
  precedence,
  entityId,
  heading = true
}: {
  precedence: ResolvedValue['precedence'];
  entityId: string;
  /** Whether to title the section; leave it out where something else already does */
  heading?: boolean;
}) => {
  const captionId = useId();
  const notes = precedenceNotes(precedence, entityId, useRuleNames());
  return (
    <section className={styles.provenanceOther}>
      {heading && <p className={styles.provenanceValue}>{t('catalog.whyThisValue')}</p>}
      <p className={styles.precedencePolicy}>
        {notes.origin}: {notes.policy.map((source, index) => `${index + 1}. ${source}`).join(' · ')}
      </p>
      <section
        className={styles.precedenceTable}
        aria-labelledby={captionId}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: lets the keyboard scroll a wide table
        tabIndex={0}
      >
        <table>
          <caption id={captionId}>{t('catalog.valuesFromEachSourceIn')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('common.source')}</th>
              <th scope="col">{t('catalog.value')}</th>
              <th scope="col">{t('catalog.rank')}</th>
              <th scope="col">{t('catalog.outcome')}</th>
            </tr>
          </thead>
          <tbody>
            {notes.rows.map(row => (
              <tr key={row.key} aria-current={row.won ? 'true' : undefined}>
                <th scope="row">
                  {row.source}
                  {row.where && <span className={styles.precedenceWhere}> · {row.where}</span>}
                </th>
                <td>{row.value}</td>
                <td>{row.rank ?? '–'}</td>
                <td>{row.outcome}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </section>
  );
};

/**
 * The ways to settle an open conflict between the value set by hand and an upstream value, from
 * the record. `upstream` is the upstream source, whichever of the two is shown.
 */
export const ReviewActions = ({
  conflictId,
  revision,
  upstream
}: {
  conflictId: string;
  /** Of the values shown, so a later change is not decided on unseen */
  revision: string;
  upstream: string;
}) => {
  const toasts = useToast();
  const resolve = useResolveConflict();
  return (
    <div className={styles.reviewActions}>
      <p className={styles.provenanceValue}>{t('catalog.changedUpstreamAfterItWas')}</p>
      <div className={styles.reviewButtons}>
        {resolutionActions.map(action => (
          <Button
            key={action.resolution}
            variant={action.resolution === 'dismiss' ? 'ghost' : 'outline'}
            tone="neutral"
            size="sm"
            title={action.hint}
            disabled={resolve.isPending}
            onClick={() =>
              resolve.mutate(
                { id: conflictId, resolution: action.resolution, revision },
                {
                  onSuccess: () =>
                    toasts.add({
                      title: resolvedMessage(action.resolution, upstream)
                    }),
                  onError: error =>
                    toasts.add({
                      title: t('common.couldNotResolveTheConflict'),
                      description: errorMessage(error),
                      type: 'danger'
                    })
                }
              )
            }
          >
            {action.label}
          </Button>
        ))}
      </div>
    </div>
  );
};

/**
 * Where the value shown came from: who wrote it, how and when, and the same for every other source
 * that holds a different value, then why it won. Opened from a chip that gives the age of the value.
 */
export const ValueProvenancePopover = ({
  resolved,
  entityId,
  canResolve = false
}: {
  resolved: Pick<
    ResolvedValue,
    'provenance' | 'conflicts' | 'precedence' | 'from' | 'attribute_id'
  >;
  /** The record shown */
  entityId: string;
  /** Offers to settle open conflicts between the value set by hand and an upstream one */
  canResolve?: boolean;
}) => (
  <Popover>
    <PopoverTrigger className={styles.chipButton} aria-label={t('catalog.whereThisValueCameFrom')}>
      {describeProvenance(resolved.provenance).when}
    </PopoverTrigger>
    <PopoverContent size="lg" align="start">
      <PopoverTitle>{t('catalog.whereThisValueCameFrom')}</PopoverTitle>
      <ProvenanceDetails provenance={resolved.provenance} />
      {isAiSource(resolved.provenance.source) && <AcceptedInput resolved={resolved} />}
      {isTranslationSource(resolved.provenance.source) && (
        <ReturnedTranslation resolved={resolved} />
      )}
      {resolved.conflicts.map(conflict => (
        <section key={conflict.source} className={styles.provenanceOther}>
          <p className={styles.provenanceValue}>
            {t('catalog.alsoSetTo', { displayValue: displayValue(conflict.value) })}
          </p>
          <ProvenanceDetails provenance={conflict.provenance} />
          {canResolve && conflict.conflict_id !== null && conflict.conflict_revision !== null && (
            <ReviewActions
              conflictId={conflict.conflict_id}
              revision={conflict.conflict_revision}
              upstream={
                conflict.source === UI_SOURCE ? resolved.provenance.source : conflict.source
              }
            />
          )}
        </section>
      ))}
      <WhyThisValue precedence={resolved.precedence} entityId={entityId} />
    </PopoverContent>
  </Popover>
);

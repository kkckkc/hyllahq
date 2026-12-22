import { UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type { CommentThread } from '@hyllahq/api-types/commentsContract';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { ResolvedValue, ValueCandidate } from '@hyllahq/api-types/valuesContract';
import { Avatar } from '../comments/Avatar';
import { format, t } from '../i18n/i18n';
import { relativeTime } from './relativeTime';
import { displayValue } from './levelAttributes';
import styles from './ValueInspector.module.css';
import { ReviewActions, useRuleNames } from './ValueProvenancePopover';
import { precedenceNotes } from './valueOwnership';
import { describeProvenance, type SourceKind, sourceKind } from './valueProvenance';
import { type CoverageState, valueCoverage } from './valueCoverage';

const KIND_LABELS: Record<SourceKind, () => string> = {
  hand: () => t('catalog.kindHand'),
  ai: () => t('catalog.kindAi'),
  rule: () => t('catalog.kindRule'),
  translation: () => t('catalog.kindTranslation'),
  upstream: () => t('catalog.kindUpstream'),
  import: () => t('catalog.kindImport')
};

const CELLS: Record<CoverageState, { mark: string; label: () => string }> = {
  own: { mark: '●', label: () => t('catalog.cellOwn') },
  fallback: { mark: '↳', label: () => t('catalog.cellFallback') },
  missing: { mark: '—', label: () => t('catalog.cellMissing') }
};

/** Why the value shown won: the order the sources are trusted in, then what each one held. */
const WhyList = ({
  precedence,
  entityId
}: {
  precedence: ResolvedValue['precedence'];
  entityId: string;
}) => {
  const notes = precedenceNotes(precedence, entityId, useRuleNames());
  return (
    <div className={styles.whyBody}>
      <div>
        <p className={styles.whyLabel}>{notes.origin}</p>
        <ol className={styles.order}>
          {notes.policy.map((source, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the same source can not rank twice, but the list is fixed
            <li key={`${index}:${source}`}>
              <span className={styles.rank}>{index + 1}</span>
              {source}
            </li>
          ))}
        </ol>
      </div>
      <ul className={styles.candidates}>
        {notes.rows.map(row => (
          <li key={row.key} className={styles.candidate} data-won={row.won || undefined}>
            <span className={styles.candidateHead}>
              <span className={styles.candidateSource}>{row.source}</span>
              <span className={styles.outcome} data-won={row.won || undefined}>
                {row.outcome}
              </span>
            </span>
            {row.where && <span className={styles.meta}>{row.where}</span>}
            <span className={styles.candidateValue}>{row.value || t('common.noValue')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

/**
 * What is known about one field: where it has values across locales and channels, and where the
 * value shown came from, with the other sources that disagree. Read-only, apart from settling
 * conflicts, which the field itself offers too.
 */
export const ValueInspector = ({
  attribute,
  resolved,
  entityId,
  recordName,
  candidates,
  locales,
  channels,
  canResolve,
  threads = [],
  onOpenThread
}: {
  attribute: Attribute | undefined;
  resolved: ResolvedValue | undefined;
  entityId: string;
  /** Names the record that holds a value set above this one */
  recordName: (id: string) => string;
  candidates: readonly ValueCandidate[];
  locales: readonly { code: string; label: string; fallback_code: string | null }[];
  channels: readonly { code: string; label: string }[];
  canResolve: boolean;
  /** The comment threads on this value */
  threads?: readonly CommentThread[];
  onOpenThread?: (id: string) => void;
}) => {
  const ruleNames = useRuleNames();

  if (!attribute) {
    return (
      <aside className={styles.inspector} aria-label={t('catalog.inspector')}>
        <p className={styles.hint}>{t('catalog.inspectorHint')}</p>
      </aside>
    );
  }

  const heldAbove = resolved !== undefined && resolved.from.entity_id !== entityId;
  const coverage = valueCoverage(attribute, candidates, locales, channels);
  const entries = resolved
    ? [
        {
          key: `${resolved.from.source}:shown`,
          shown: true,
          source: resolved.from.source,
          value: resolved.value,
          provenance: resolved.provenance,
          conflict: undefined
        },
        ...resolved.conflicts.map(conflict => ({
          key: `${conflict.source}:other`,
          shown: false,
          source: conflict.source,
          value: conflict.value,
          provenance: conflict.provenance,
          conflict
        }))
      ]
    : [];

  return (
    <aside className={styles.inspector} aria-label={t('catalog.inspector')}>
      <section>
        <p className={styles.eyebrow}>{t('catalog.selectedValue')}</p>
        <p className={styles.name}>{attribute.label}</p>
      </section>

      <section aria-labelledby="coverage-title">
        <h3 id="coverage-title" className={styles.title}>
          {t('catalog.coverage')}
        </h3>
        {heldAbove ? (
          <p className={styles.note}>
            {t('catalog.coverageInherited', { record: recordName(resolved.from.entity_id) })}
          </p>
        ) : (
          <>
            <table className={styles.matrix}>
              <thead>
                <tr>
                  <td />
                  {coverage.columns.map(column => (
                    <th key={column.code} scope="col">
                      {column.label !== ''
                        ? column.label
                        : coverage.columns.length > 1
                          ? t('catalog.sharedColumn')
                          : t('common.allChannels')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {coverage.rows.map(row => (
                  <tr key={row.code}>
                    <th scope="row">{row.label === '' ? t('common.allLocales') : row.code}</th>
                    {row.cells.map((state, index) => (
                      <td
                        key={coverage.columns[index]?.code}
                        className={styles.cell}
                        data-state={state}
                        title={CELLS[state].label()}
                      >
                        <span aria-hidden="true">{CELLS[state].mark}</span>
                        <span className={styles.visuallyHidden}>{CELLS[state].label()}</span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className={styles.legend}>{t('catalog.coverageLegend')}</p>
          </>
        )}
      </section>

      <section aria-labelledby="provenance-title">
        <h3 id="provenance-title" className={styles.title}>
          {t('catalog.provenance')}
        </h3>
        {entries.length === 0 ? (
          <p className={styles.note}>{t('catalog.noValueYet')}</p>
        ) : (
          <ol className={styles.timeline}>
            {entries.map(entry => {
              const details = describeProvenance(entry.provenance, new Date(), ruleNames);
              const kind = sourceKind(entry.source);
              return (
                <li key={entry.key}>
                  <span className={styles.entryHead}>
                    <span className={styles.kind} data-kind={kind}>
                      {KIND_LABELS[kind]()}
                    </span>
                    {entry.shown && <span className={styles.shown}>{t('catalog.shownNow')}</span>}
                    <span className={styles.what}>
                      {displayValue(entry.value) || t('common.noValue')}
                    </span>
                  </span>
                  <span className={styles.meta} title={details.at}>
                    {details.source} · {details.writer} · {details.when}
                  </span>
                  {canResolve &&
                    entry.conflict &&
                    entry.conflict.conflict_id !== null &&
                    entry.conflict.conflict_revision !== null && (
                      <ReviewActions
                        conflictId={entry.conflict.conflict_id}
                        revision={entry.conflict.conflict_revision}
                        upstream={
                          entry.source === UI_SOURCE && resolved
                            ? resolved.provenance.source
                            : entry.source
                        }
                      />
                    )}
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {threads.length > 0 && (
        <details className={styles.fold}>
          <summary>
            {t('comments.title')} ({format().number(threads.length)})
          </summary>
          <ul className={styles.threads}>
            {threads.map(thread => {
              const first = thread.comments[0];
              const last = thread.comments.at(-1);
              const replies = thread.comments.length - 1;
              return (
                <li key={thread.id}>
                  <button
                    type="button"
                    className={styles.thread}
                    aria-label={t('comments.openThread', { place: attribute.label })}
                    onClick={() => onOpenThread?.(thread.id)}
                  >
                    <span className={styles.threadHead}>
                      <Avatar name={first?.author?.name ?? null} small />
                      <span className={styles.candidateSource}>{first?.author?.name}</span>
                      <span className={styles.meta}>
                        {relativeTime(last?.created_at ?? thread.created_at)}
                      </span>
                      {thread.resolved_at !== null && (
                        <span className={styles.outcome} data-won>
                          {t('comments.statusResolved')}
                        </span>
                      )}
                    </span>
                    <span className={styles.candidateValue}>{first?.body}</span>
                    {replies > 0 && (
                      <span className={styles.meta}>
                        {t('comments.replyCount', { count: replies })}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </details>
      )}

      {resolved && (
        <details className={styles.fold}>
          <summary>{t('catalog.whyThisValue')}</summary>
          <WhyList precedence={resolved.precedence} entityId={entityId} />
        </details>
      )}
    </aside>
  );
};

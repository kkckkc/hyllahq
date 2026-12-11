import type { ResolvedValue, ValueProvenance } from '@hyllahq/api-types/valuesContract';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@hyllahq/components/Popover';
import { Link } from '@tanstack/react-router';
import styles from './EntityDetailPage.module.css';
import { displayValue } from './levelAttributes';
import { describeProvenance } from './valueProvenance';
import { precedenceNotes } from './valueOwnership';
import { useId } from 'react';

const ProvenanceDetails = ({ provenance }: { provenance: ValueProvenance }) => {
  const details = describeProvenance(provenance);
  return (
    <dl className={styles.provenance}>
      <dt>Source</dt>
      <dd>{details.source}</dd>
      <dt>By</dt>
      <dd>{details.writer}</dd>
      <dt>When</dt>
      <dd title={details.at}>{details.when}</dd>
      {details.job && (
        <>
          <dt>Job</dt>
          <dd>
            <Link to="/jobs" search={{ run: details.job }}>
              View import
            </Link>
          </dd>
        </>
      )}
      {details.rawRef && (
        <>
          <dt>Read from</dt>
          <dd>{details.rawRef}</dd>
        </>
      )}
    </dl>
  );
};

/**
 * Why the value shown won: the precedence that applied, where it is set, and what happened to
 * each value resolution looked at. Values that lost are kept, so they are all listed.
 */
const WhyThisValue = ({
  precedence,
  entityId
}: {
  precedence: ResolvedValue['precedence'];
  entityId: string;
}) => {
  const captionId = useId();
  const notes = precedenceNotes(precedence, entityId);
  return (
    <section className={styles.provenanceOther}>
      <p className={styles.provenanceValue}>Why this value</p>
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
          <caption id={captionId}>Values from each source, in the order they were weighed</caption>
          <thead>
            <tr>
              <th scope="col">Source</th>
              <th scope="col">Value</th>
              <th scope="col">Rank</th>
              <th scope="col">Outcome</th>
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
 * Where the value shown came from: who wrote it, how and when, and the same for every other source
 * that holds a different value, then why it won. Opened from a chip that gives the age of the value.
 */
export const ValueProvenancePopover = ({
  resolved,
  entityId
}: {
  resolved: Pick<ResolvedValue, 'provenance' | 'conflicts' | 'precedence'>;
  /** The record shown */
  entityId: string;
}) => (
  <Popover>
    <PopoverTrigger className={styles.chipButton} aria-label="Where this value came from">
      {describeProvenance(resolved.provenance).when}
    </PopoverTrigger>
    <PopoverContent size="lg" align="start">
      <PopoverTitle>Where this value came from</PopoverTitle>
      <ProvenanceDetails provenance={resolved.provenance} />
      {resolved.conflicts.map(conflict => (
        <section key={conflict.source} className={styles.provenanceOther}>
          <p className={styles.provenanceValue}>Also set to {displayValue(conflict.value)}</p>
          <ProvenanceDetails provenance={conflict.provenance} />
        </section>
      ))}
      <WhyThisValue precedence={resolved.precedence} entityId={entityId} />
    </PopoverContent>
  </Popover>
);

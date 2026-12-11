import type { ResolvedValue, ValueProvenance } from '@hyllahq/api-types/valuesContract';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@hyllahq/components/Popover';
import { Link } from '@tanstack/react-router';
import styles from './EntityDetailPage.module.css';
import { displayValue } from './levelAttributes';
import { describeProvenance } from './valueProvenance';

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
 * Where the value shown came from: who wrote it, how and when, and the same for every other source
 * that holds a different value. Opened from a chip that gives the age of the value.
 */
export const ValueProvenancePopover = ({
  resolved
}: {
  resolved: Pick<ResolvedValue, 'provenance' | 'conflicts'>;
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
    </PopoverContent>
  </Popover>
);

import type { DeliveryTarget, LivePreview } from '@hyllahq/api-types/deliveriesContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { matchText } from '../targets/targetText';
import styles from '../targets/Targets.module.css';
import type { useChannelTargets } from '../targets/targetQueries';

/** Delivery targets to choose from, under the channel each belongs to. */
export const ChannelTargetsField = ({
  available,
  selected,
  previews,
  problemOf,
  noteOf,
  stacked = false,
  onChange
}: {
  available: ReturnType<typeof useChannelTargets>;
  selected: readonly string[];
  /** What the criteria match for each target; left out when it is sent everything */
  previews: readonly LivePreview[] | undefined;
  /** Why a target cannot be chosen; null when it can */
  problemOf: (target: DeliveryTarget) => string | null;
  /** What else to know about a target */
  noteOf: (target: DeliveryTarget) => string | null;
  /** A section of a page of its own */
  stacked?: boolean | undefined;
  onChange: (targets: string[]) => void;
}) => {
  const channels = available.channels.filter(({ targets }) => targets.length > 0);
  return (
    <fieldset className={styles.group} data-stacked={stacked || undefined}>
      <legend>{t('channels.publicationTargets')}</legend>
      {available.error && <p role="alert">{errorMessage(available.error)}</p>}
      {available.loaded && channels.length === 0 && (
        <p className={styles.muted}>{t('targets.noTargets')}</p>
      )}
      {channels.length > 0 && (
        <div className={styles.channels}>
          {channels.map(({ channel, targets }) => (
            <fieldset key={channel.code} className={styles.channel}>
              <legend>{channel.label}</legend>
              {targets.map(target => {
                const chosen = selected.includes(target.id);
                const problem = problemOf(target);
                const note = noteOf(target);
                const preview = chosen
                  ? previews?.find(one => one.target_id === target.id)
                  : undefined;
                return (
                  <div key={target.id} className={styles.target}>
                    <Checkbox
                      checked={chosen}
                      // One that was chosen before can always be left out
                      disabled={problem !== null && !chosen}
                      onCheckedChange={checked =>
                        onChange(
                          checked
                            ? [...selected, target.id]
                            : selected.filter(one => one !== target.id)
                        )
                      }
                    >
                      <span className={styles.targetText}>
                        {target.name}{' '}
                        <span className={styles.targetNote}>
                          {[
                            ...(target.locale === '' ? [] : [target.locale]),
                            ...(note === null ? [] : [note]),
                            ...(problem === null ? [] : [problem])
                          ].join(' · ')}
                        </span>
                      </span>
                    </Checkbox>
                    {preview && (
                      <span
                        className={[
                          styles.targetCount,
                          preview.problem === null ? styles.muted : styles.error
                        ].join(' ')}
                      >
                        {matchText(preview)}
                      </span>
                    )}
                  </div>
                );
              })}
            </fieldset>
          ))}
        </div>
      )}
    </fieldset>
  );
};

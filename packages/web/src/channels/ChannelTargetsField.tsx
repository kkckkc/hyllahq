import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import type { LivePreview } from '@hyllahq/api-types/liveDeliveriesContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { useId } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import styles from '../liveDeliveries/LiveDeliveries.module.css';
import type { useChannelTargets } from '../liveDeliveries/liveDeliveryQueries';
import { deliveryReason } from './deliveryRunText';

const matchText = ({ matched, problem }: LivePreview) =>
  problem === null ? t('liveDeliveries.matches', { count: matched ?? 0 }) : deliveryReason(problem);

/** Delivery targets to choose from, under the channel each belongs to. */
export const ChannelTargetsField = ({
  available,
  selected,
  previews,
  problemOf,
  noteOf,
  missing,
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
  /** Whether saving was tried without a target */
  missing: boolean;
  onChange: (targets: string[]) => void;
}) => {
  const describedBy = useId();
  const channels = available.channels.filter(({ targets }) => targets.length > 0);
  return (
    <fieldset className={styles.group} aria-describedby={`${describedBy}-error`}>
      <legend>{t('channels.publicationTargets')}</legend>
      {available.error && <p role="alert">{errorMessage(available.error)}</p>}
      {available.loaded && channels.length === 0 && (
        <p className={styles.muted}>{t('liveDeliveries.noTargets')}</p>
      )}
      {channels.map(({ channel, targets }) => (
        <fieldset key={channel.code} className={styles.channel}>
          <legend>{channel.label}</legend>
          {targets.map(target => {
            const chosen = selected.includes(target.id);
            const problem = problemOf(target);
            const note = noteOf(target);
            const preview = chosen ? previews?.find(one => one.target_id === target.id) : undefined;
            return (
              <div key={target.id} className={styles.target}>
                <Checkbox
                  checked={chosen}
                  // One that was chosen before can always be left out
                  disabled={problem !== null && !chosen}
                  onCheckedChange={checked =>
                    onChange(
                      checked ? [...selected, target.id] : selected.filter(one => one !== target.id)
                    )
                  }
                >
                  {[
                    target.name,
                    ...(target.locale === '' ? [] : [target.locale]),
                    ...(note === null ? [] : [note]),
                    ...(problem === null ? [] : [problem])
                  ].join(' · ')}
                </Checkbox>
                {preview && (
                  <span className={preview.problem === null ? styles.muted : styles.error}>
                    {matchText(preview)}
                  </span>
                )}
              </div>
            );
          })}
        </fieldset>
      ))}
      <div id={`${describedBy}-error`} role="alert" className={styles.error}>
        {missing && selected.length === 0 && t('liveDeliveries.targetMissing')}
      </div>
    </fieldset>
  );
};

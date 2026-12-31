import type { Channel } from '@hyllahq/api-types/channelsContract';
import { CheckIcon } from '@hyllahq/components/icons';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { format, t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelOverview.module.css';

/** What is left to do before a new channel sends anything. */
export const ChannelSetupSteps = ({
  channel,
  records,
  onFields
}: {
  channel: Channel;
  /** How many records it sends; left out when that is not known */
  records: number | undefined;
  /** Opens where the fields are named */
  onFields: () => void;
}) => {
  const workspace = useWorkspaceId();
  const locales = useQuery(localesQuery(workspace));
  const fields = channel.attribute_mappings.length + channel.templates.length;
  const languages = channel.locale_codes.map(
    code => locales.data?.find(locale => locale.code === code)?.label ?? code
  );
  const steps: {
    done: boolean;
    title: string;
    text: string;
    link?: (text: string) => ReactNode;
  }[] = [
    {
      done: true,
      title: t('channels.stepProducts'),
      text: [
        ...(records === undefined ? [] : [t('catalogs.recordCount', { count: records })]),
        ...languages,
        ...channel.currency_codes
      ].join(', ')
    },
    {
      done: fields > 0,
      title: t('channels.stepFields'),
      text:
        fields > 0 ? t('channels.stepFieldsDone', { count: fields }) : t('channels.stepFieldsText'),
      link: text => (
        <button type="button" className={styles.stepLink} onClick={onFields}>
          {text}
        </button>
      )
    },
    {
      done: false,
      title: t('channels.stepTarget'),
      text: t('channels.stepTargetText'),
      link: text => (
        <Link
          to="/$workspace/channels/$channel/targets/new"
          params={{ workspace, channel: channel.code }}
          search={{}}
          className={styles.stepLink}
        >
          {text}
        </Link>
      )
    }
  ];
  return (
    <section aria-labelledby="channel-setup" className={styles.panel}>
      <div className={styles.blockHead}>
        <h2 id="channel-setup">{t('channels.setUpTitle')}</h2>
        <span className={styles.note}>
          {t('channels.setUpDone', {
            done: format().number(steps.filter(({ done }) => done).length),
            total: format().number(steps.length)
          })}
        </span>
      </div>
      <ol className={styles.chain}>
        {steps.map(({ done, title, text, link }, index) => (
          <li key={title} className={styles.step} data-done={done || undefined}>
            <h3>
              {done ? (
                <>
                  <CheckIcon />
                  <span className={styles.visuallyHidden}>{t('channels.stepIsDone')}</span>
                </>
              ) : (
                `${format().number(index + 1)} ·`
              )}{' '}
              {link ? link(title) : title}
            </h3>
            <p className={styles.note}>{text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
};

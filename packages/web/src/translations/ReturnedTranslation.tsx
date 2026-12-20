import type { ResolvedValue } from '@hyllahq/api-types/valuesContract';
import { useQuery } from '@tanstack/react-query';
import { Fragment } from 'react';
import styles from '../catalog/EntityDetailPage.module.css';
import { displayValue } from '../catalog/levelAttributes';
import { relativeTime } from '../catalog/relativeTime';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { translationProvenanceQuery } from './translationQueries';

/** A detail the service told about a translation, as text. */
const detailText = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

/**
 * Where a value a translation service returned came from: the job it was sent in, who sent it,
 * what it was translated from and what the service told about it.
 */
export const ReturnedTranslation = ({
  resolved
}: {
  resolved: Pick<ResolvedValue, 'from' | 'attribute_id'>;
}) => {
  const workspace = useWorkspaceId();
  const { entity_id, locale, catalog, channel } = resolved.from;
  const provenance = useQuery(
    translationProvenanceQuery(workspace, {
      entity_id,
      attribute_id: resolved.attribute_id,
      locale,
      catalog,
      channel
    })
  );
  const returned = provenance.data;
  if (!returned) return null;
  return (
    <dl className={styles.provenance}>
      <dt>{t('translations.returnedBy')}</dt>
      <dd>{returned.service_label ?? returned.service}</dd>
      <dt>{t('translations.jobLabel')}</dt>
      <dd>{returned.job_name}</dd>
      {returned.external_id && (
        <>
          <dt>{t('translations.externalId')}</dt>
          <dd>{returned.external_id}</dd>
        </>
      )}
      <dt>{t('translations.sentBy')}</dt>
      <dd>{returned.requested_by?.name ?? '–'}</dd>
      <dt>{t('translations.returned')}</dt>
      <dd title={format().dateTime(returned.returned_at)}>{relativeTime(returned.returned_at)}</dd>
      <dt>{t('translations.translatedFrom')}</dt>
      <dd>
        <code>{returned.source_locale}</code> {displayValue(returned.source_value)}
      </dd>
      {Object.entries(returned.details ?? {}).map(([name, value]) => (
        <Fragment key={name}>
          <dt>{name}</dt>
          <dd>{detailText(value)}</dd>
        </Fragment>
      ))}
    </dl>
  );
};

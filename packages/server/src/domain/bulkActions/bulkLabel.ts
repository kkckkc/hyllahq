import { type BulkLabel, bulkLabelSchema } from '@hyllahq/api-types/bulkActionsContract';
import type { Translator } from '../../i18n/translator';
import type { JobRunDb } from '../jobs/db/jobsDatabase';

export type { BulkLabel };
export type BulkLabelAction = BulkLabel['action'];
export { bulkLabelSchema };

export const bulkLabelText = ({ action, records, undo }: BulkLabel, { t }: Translator) => {
  const label =
    action.type === 'replace'
      ? t('job.replace', { find: action.find, replace: action.replace, count: records })
      : action.type === 'ai_classify'
        ? t('job.aiClassify', { count: records })
        : action.type === 'ai_extract'
          ? t('job.aiExtract', { count: records })
          : action.type === 'ai_tag_assets'
            ? t('job.aiTagAssets', { count: records })
            : action.type === 'ai_generate_content'
              ? t('job.aiGenerateContent', { count: records })
              : 'run' in action
                ? t(action.type === 'approve_run' ? 'job.approveRun' : 'job.rejectRun', {
                    run: action.run,
                    count: records
                  })
                : t(action.type === 'set' ? 'job.set' : 'job.fillEmpty', {
                    attribute: action.attribute,
                    count: records
                  });
  return undo ? t('job.undo', { label }) : label;
};

/** The name of a run: worded from its parts, else as it was stored before they were kept. */
export const runLabel = (run: Pick<JobRunDb, 'payload'>, translator: Translator) => {
  const parts = bulkLabelSchema.safeParse(run.payload['labelParts']);
  if (parts.success) return bulkLabelText(parts.data, translator);
  return String(run.payload['label'] ?? translator.t('job.bulkAction'));
};

import type {
  ModelChange,
  ModelCriteria,
  ModelDocument
} from '@hyllahq/api-types/modelTransferContract';
import { useRecordNames } from '../attributeTypes/useRecordNames';
import { criteriaWords } from '../criteria/criteriaWords';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ModelTransferPage.module.css';
import { criteriaByCode, modelCriteriaNames, recordsAskedFor } from './modelCriteriaNames';

const Words = ({
  criteria,
  models
}: {
  criteria: ModelCriteria;
  models: readonly ModelDocument[];
}) => {
  const resolve = useRecordNames(useWorkspaceId(), {
    entity: recordsAskedFor(criteria, models),
    asset: []
  });
  const names = modelCriteriaNames(criteria, models, resolve);
  return <>{criteriaWords(criteriaByCode(criteria), names).join(' · ')}</>;
};

/** What a category follows here and what it would follow after the import, in words. */
export const CriteriaChange = ({
  action,
  criteria: { before, after },
  current,
  document
}: {
  action: ModelChange['action'];
  criteria: NonNullable<ModelChange['criteria']>;
  /** The model of this workspace, once loaded */
  current: ModelDocument | undefined;
  document: ModelDocument;
}) => {
  const here = current ? [current] : [];
  const side = (criteria: ModelCriteria | null, models: readonly ModelDocument[]) =>
    criteria ? <Words criteria={criteria} models={models} /> : t('modelTransfer.noCriteria');
  return (
    <dl className={styles.criteria}>
      {action === 'change' && (
        <div>
          <dt>{t('modelTransfer.criteriaNow')}</dt>
          <dd>{side(before, [...here, document])}</dd>
        </div>
      )}
      <div>
        <dt>{t('modelTransfer.criteriaAfter')}</dt>
        <dd>{side(after, [document, ...here])}</dd>
      </div>
    </dl>
  );
};

import type { CatalogRulePreview } from '@hyllahq/api-types/catalogsContract';
import { NOT_IN_CATALOGS } from '@hyllahq/api-types/catalogsContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { attributesQuery } from '../attributes/attributeQueries';
import styles from '../categories/CategoryDialog.module.css';
import { RuleConditions } from '../categories/RuleEditor';
import { finishedRows, newRuleDraft, type RuleDraft } from '../categories/ruleDraft';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The conditions of a catalog or channel, a section for each record type that has any. */
export const TypedConditions = ({
  drafts,
  found,
  hint,
  onChange
}: {
  drafts: readonly RuleDraft[];
  /** What the finished conditions of each type match alone, once it is known */
  found: CatalogRulePreview['types'] | undefined;
  /** What happens to records of other types */
  hint: string;
  onChange: (drafts: RuleDraft[]) => void;
}) => {
  const workspace = useWorkspaceId();
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const attributes = useQuery(attributesQuery(workspace)).data ?? [];
  // Counts the removed sections, as the fields of the others start over with their own values
  const [removals, setRemovals] = useState(0);
  const covered = new Set(drafts.map(draft => draft.entityTypeId));
  const free = types.find(type => !covered.has(type.id));
  /** How many records each finished row of a type matches alone */
  const countsOf = (draft: RuleDraft) => {
    const counts = found?.find(one => one.entity_type_id === draft.entityTypeId);
    return new Map(
      finishedRows(draft, attributes).flatMap(({ row }, index) => {
        const count = counts?.condition_counts[index];
        return count === undefined ? [] : [[row.key, count] as const];
      })
    );
  };

  return (
    <>
      {drafts.map((draft, index) => {
        const type = types.find(one => one.id === draft.entityTypeId);
        const name = type?.label ?? draft.entityTypeId;
        return (
          <section
            // biome-ignore lint/suspicious/noArrayIndexKey: the type of a section can change
            key={`${removals}-${index}`}
            aria-label={t('catalogs.conditionsFor', { type: name })}
            className={styles.rules}
          >
            <RuleConditions
              draft={draft}
              types={types.filter(one => one.id === draft.entityTypeId || !covered.has(one.id))}
              without={NOT_IN_CATALOGS}
              counts={countsOf(draft)}
              onChange={next => onChange(drafts.map((one, at) => (at === index ? next : one)))}
            />
            {drafts.length > 1 && (
              <div>
                <Button
                  variant="ghost"
                  tone="neutral"
                  size="sm"
                  onClick={() => {
                    onChange(drafts.filter((_, at) => at !== index));
                    setRemovals(removals + 1);
                  }}
                >
                  {t('catalogs.removeType', { type: name })}
                </Button>
              </div>
            )}
          </section>
        );
      })}
      {free && (
        <div>
          <Button
            variant="outline"
            tone="neutral"
            size="sm"
            onClick={() => onChange([...drafts, newRuleDraft(free.id)])}
          >
            {t('catalogs.addType')}
          </Button>
        </div>
      )}
      <p className={styles.muted}>{hint}</p>
    </>
  );
};

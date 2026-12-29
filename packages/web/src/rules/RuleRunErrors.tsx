import type { Rule } from '@hyllahq/api-types/rulesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { channelsQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { errorLabel } from './ruleLabels';
import { ruleRunErrorsQuery } from './ruleQueries';
import { placeLabels } from './ruleScopes';
import styles from './RuleStatus.module.css';

const ErrorList = ({ rule, at }: { rule: Rule; at: string }) => {
  const workspace = useWorkspaceId();
  const errors = useInfiniteQuery(ruleRunErrorsQuery(workspace, rule.id, at));
  const attributes = useQuery(attributesQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  if (errors.error) return <p role="alert">{errorMessage(errors.error)}</p>;
  if (!errors.data) return null;
  const items = errors.data.pages.flatMap(page => page.items);
  const restricted = errors.data.pages.some(page => page.restricted);
  return (
    <>
      {items.length === 0 && !restricted && !errors.hasNextPage && (
        <p className={styles.why}>{t('rules.runErrorsGone')}</p>
      )}
      <ul className={styles.errors} aria-label={t('rules.runErrorsTitle')}>
        {[...Map.groupBy(items, ({ entity_id }) => entity_id)].map(([entityId, errors]) => (
          <li key={entityId}>
            <Link
              to="/$workspace/catalog/$entityTypeId/$entityId"
              params={{ workspace, entityTypeId: rule.entity_type_id, entityId }}
            >
              {errors[0]!.name}
            </Link>
            {errors.map(({ seq, attribute_id, locale, channel, catalog, code, message }) => (
              <span key={seq} className={styles.why}>
                {[
                  attributes.data?.find(({ id }) => id === attribute_id)?.label,
                  ...(locale === null || channel === null
                    ? []
                    : placeLabels(
                        { locale, channel, catalog: catalog || unscoped },
                        locales.data,
                        channels.data,
                        catalogs.data
                      )),
                  errorLabel(code) === message ? message : `${errorLabel(code)}: ${message}`
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            ))}
          </li>
        ))}
      </ul>
      {restricted && <p className={styles.why}>{t('rules.previewRestricted')}</p>}
      {errors.hasNextPage && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={errors.isFetchingNextPage}
          onClick={() => errors.fetchNextPage()}
        >
          {t('rules.runErrorsMore')}
        </Button>
      )}
    </>
  );
};

/** The records the last run of a rule had a problem with, each with a link. */
export const RuleRunErrors = ({
  rule,
  at,
  open,
  onOpenChange
}: {
  rule: Rule;
  /** When the run ended, which tells it from the next one */
  at: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent size="lg">
      <DialogHeader>
        <DialogTitle>{t('rules.runErrorsTitle')}</DialogTitle>
        <DialogDescription>{t('rules.runErrorsHint', { name: rule.name })}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <ErrorList rule={rule} at={at} />
      </DialogBody>
      <DialogActions>
        <DialogClose render={<Button type="button" variant="ghost" tone="neutral" />}>
          {t('common.close')}
        </DialogClose>
      </DialogActions>
    </DialogContent>
  </Dialog>
);

import { setupStepSchema, type SetupStep } from '@hyllahq/api-types/workspacesContract';
import { Button } from '@hyllahq/components/Button';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCurrentWorkspace } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { LocalesContent } from '../locales/LocalesPage';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from './currentWorkspace';
import styles from './WorkspaceSetupPage.module.css';
import {
  ChannelsSetupStep,
  ErpSetupStep,
  InvitationsSetupStep,
  ModelSetupStep
} from './WorkspaceSetupSteps';

type Step = 'identity' | SetupStep | 'summary';
const steps = ['identity', ...setupStepSchema.options] as const;
const stepLabel = (step: Step) => t(`workspaces.step_${step}`);

export const WorkspaceSetupPage = ({ step }: { step?: Step }) => {
  const workspace = useWorkspaceId();
  const currentWorkspace = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const queryKey = ['workspaceSetup', workspace];
  const progress = useQuery({
    queryKey,
    queryFn: () => api.workspaces.getSetup({ workspace })
  });
  const active =
    step ??
    setupStepSchema.options.find(candidate => progress.data?.[candidate] === 'pending') ??
    'summary';
  const focusHeading = useCallback((heading: HTMLHeadingElement | null) => {
    heading?.focus();
  }, []);

  const goTo = (step: Step) =>
    navigate({
      to: '/$workspace/settings/setup',
      params: { workspace },
      search: { step }
    });
  const next = (step: SetupStep) => steps[steps.indexOf(step) + 1] ?? 'summary';
  const update = useMutation({
    mutationFn: (change: { step: SetupStep; status: 'completed' | 'skipped' }) =>
      api.workspaces.setSetupStep({ workspace, ...change }),
    onSuccess: async (_, change) => {
      await queryClient.invalidateQueries({ queryKey });
      await goTo(next(change.step));
    }
  });
  const busy = useIsMutating() > 0;
  const openWorkspace = () => navigate({ to: '/$workspace', params: { workspace } });

  if (progress.isPending) return <p className={styles.page}>{t('common.loading')}</p>;
  if (progress.error || !progress.data) {
    return (
      <div className={styles.page}>
        <p role="alert">{errorMessage(progress.error)}</p>
        <div className={styles.actions}>
          <Button onClick={() => progress.refetch()}>{t('workspaces.retrySetup')}</Button>
          <Button variant="ghost" tone="neutral" onClick={openWorkspace}>
            {t('workspaces.finishLater')}
          </Button>
        </div>
      </div>
    );
  }

  const statuses = progress.data;
  const previous = active === 'summary' ? steps.at(-1) : steps[steps.indexOf(active) - 1];
  const optional = active !== 'identity' && active !== 'summary';

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.settings')}
        title={t('workspaces.setup')}
        subtitle={currentWorkspace?.name}
      />
      <nav aria-label={t('workspaces.setupSteps')}>
        <ol className={styles.steps}>
          {steps.map(candidate => {
            const status = candidate === 'identity' ? 'completed' : statuses[candidate];
            return (
              <li key={candidate}>
                <button
                  type="button"
                  className={styles.step}
                  aria-current={candidate === active ? 'step' : undefined}
                  disabled={busy}
                  onClick={() => {
                    update.reset();
                    void goTo(candidate);
                  }}
                >
                  <span>{stepLabel(candidate)}</span>
                  <small>{t(`workspaces.status_${status}`)}</small>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
      <section className={styles.panel} aria-labelledby="setup-step-heading">
        <h2 id="setup-step-heading" key={active} ref={focusHeading} tabIndex={-1}>
          {stepLabel(active)}
        </h2>
        {active === 'identity' && (
          <dl className={styles.identity}>
            <dt>{t('common.name')}</dt>
            <dd>{currentWorkspace?.name}</dd>
            <dt>{t('common.identifier')}</dt>
            <dd>{workspace}</dd>
          </dl>
        )}
        {active === 'locales' && <LocalesContent setup />}
        {active === 'erp_import' && <ErpSetupStep />}
        {active === 'data_model' && <ModelSetupStep />}
        {active === 'channels' && <ChannelsSetupStep />}
        {active === 'invitations' && <InvitationsSetupStep />}
        {active === 'summary' && <p>{t('workspaces.summaryHelp')}</p>}
        {update.error && <p role="alert">{errorMessage(update.error)}</p>}
        <div className={styles.footer}>
          <div className={styles.actions}>
            {previous && (
              <Button variant="ghost" tone="neutral" disabled={busy} onClick={() => goTo(previous)}>
                {t('transfers.back')}
              </Button>
            )}
            {active !== 'summary' && (
              <Button variant="ghost" tone="neutral" disabled={busy} onClick={openWorkspace}>
                {t('workspaces.finishLater')}
              </Button>
            )}
          </div>
          <div className={styles.actions}>
            {optional && (
              <>
                <Button
                  variant="outline"
                  tone="neutral"
                  disabled={busy}
                  onClick={() => update.mutate({ step: active, status: 'skipped' })}
                >
                  {t('translations.skip')}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => update.mutate({ step: active, status: 'completed' })}
                >
                  {t('common.done')}
                </Button>
              </>
            )}
            {active === 'identity' && (
              <Button disabled={busy} onClick={() => goTo('locales')}>
                {t('common.done')}
              </Button>
            )}
            {active === 'summary' && (
              <Button disabled={busy} onClick={openWorkspace}>
                {t('workspaces.openWorkspace')}
              </Button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};

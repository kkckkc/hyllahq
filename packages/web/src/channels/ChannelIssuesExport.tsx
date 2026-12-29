import { CHANNEL_ISSUES_DIRECT_EXPORT_LIMIT } from '@hyllahq/api-types/readinessContract';
import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { saveFile } from '../transfers/transferDraft';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  type ChannelIssuesSearch,
  channelIssuesExportQuery,
  issuesFilter
} from './channelIssueQueries';
import styles from './ChannelOverview.module.css';

/**
 * Downloads the report as it is filtered. A small one comes at once; a large one is written by a
 * job, which this shows and which the inbox links back to.
 */
export const ChannelIssuesExport = ({
  channel,
  search,
  lines,
  onStarted
}: {
  channel: string;
  search: ChannelIssuesSearch;
  /** How many lines the file will have */
  lines: number;
  onStarted: (runId: string) => void;
}) => {
  const workspace = useWorkspaceId();
  const runId = search.export;
  const run = useQuery({
    ...channelIssuesExportQuery(workspace, channel, runId ?? ''),
    enabled: runId !== undefined
  });
  const start = useMutation({
    mutationFn: async () => {
      const asked = { workspace, channel, ...issuesFilter(search) };
      if (lines > CHANNEL_ISSUES_DIRECT_EXPORT_LIMIT) {
        onStarted((await api.channelIssues.exports.create(asked)).id);
        return;
      }
      const file = await api.channelIssues.exportNow(asked);
      saveFile(file, file.name || `validation-${channel}.csv`);
    }
  });
  const download = useMutation({
    mutationFn: async (id: string) => {
      const file = await api.channelIssues.exports.download({ workspace, channel, id });
      saveFile(file, file.name || `validation-${channel}.csv`);
    }
  });
  const failure = start.error ?? download.error ?? run.error;
  const data = runId === undefined ? undefined : run.data;
  return (
    <>
      <Button
        variant="outline"
        tone="neutral"
        size="sm"
        disabled={start.isPending || lines === 0}
        onClick={() => start.mutate()}
      >
        {t('channels.issuesExport')}
      </Button>
      {data && (
        <span role="status" className={styles.note}>
          {data.status === 'succeeded' && data.file ? (
            <Button
              variant="ghost"
              tone="neutral"
              size="sm"
              disabled={download.isPending}
              onClick={() => download.mutate(data.id)}
            >
              {t('audit.downloadFile', { name: data.file.name })}
            </Button>
          ) : data.status === 'failed' || data.status === 'cancelled' ? (
            t('audit.exportFailed')
          ) : (
            t('channels.issuesExportRunning', {
              done: format().number(data.done),
              total: format().number(data.total ?? 0)
            })
          )}
        </span>
      )}
      {failure && <p role="alert">{errorMessage(failure)}</p>}
    </>
  );
};

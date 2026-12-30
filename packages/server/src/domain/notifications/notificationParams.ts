import type { AssetKind } from '@hyllahq/api-types/assetsContract';
import type { DeliveryReason } from '@hyllahq/api-types/deliveriesContract';
import type { LiveRunReason } from '@hyllahq/api-types/liveDelivery';
import type { RecurringReason } from '@hyllahq/api-types/recurringContract';
import type { SignalKind } from '@hyllahq/api-types/signalsContract';
import type { MessageKey, Translator } from '../../i18n/translator';
import { type BulkLabel, bulkLabelText } from '../bulkActions/bulkLabel';

/*
 * What a notification is about: names, counts and dates, never worded phrases, so that it can be
 * worded in the language and formats of whoever reads it.
 */
export type NotificationParams =
  | { type: 'change.submitted'; user: string | null; record: string; request: string }
  | {
      /** A bulk action or import proposed changes to many records. */
      type: 'run.submitted';
      user: string | null;
      label: BulkLabel | string;
      count: number;
    }
  | { type: 'rule.submitted'; rule: string }
  | {
      type: 'run.decided';
      decision: 'approve' | 'reject';
      user: string | null;
      run: string;
      count: number;
      comment: string | null;
    }
  | { type: 'run.handled'; label: BulkLabel | string; done: number; failed: number }
  | {
      type: 'change.approved' | 'change.rejected';
      user: string | null;
      record: string;
      comment: string;
    }
  | {
      type: 'comment.mention' | 'comment.reply';
      user: string | null;
      record: string;
      excerpt: string;
    }
  | { type: 'view.changed'; view: string; added: number; removed: number; total: number }
  | { type: 'asset.rights_expiring'; asset: string; expires: string; days: number }
  | { type: 'asset.rights_expired'; asset: string; expires: string }
  | {
      type: 'asset.missing';
      record: string;
      channel: string;
      role: string;
      asset_kind: AssetKind;
      found: number;
      required: number;
    }
  | { type: 'document.missing'; record: string; channel: string; role: string }
  | {
      type: 'document.expiring';
      record: string;
      channel: string;
      role: string;
      expires: string;
      days: number;
    }
  | { type: 'document.expired'; record: string; channel: string; role: string; expires: string }
  | {
      type: 'bulk.finished';
      label: BulkLabel | string;
      changed: number;
      /** Left out by notifications from before runs proposed */
      proposed?: number;
      skipped: number;
      failed: number;
    }
  | { type: 'bulk.stopped'; label: BulkLabel | string }
  | { type: 'release.rollback'; outcome: 'published' | 'partial' | 'failed' }
  | { type: 'release.approval'; release: string; channel: string; products: number }
  | { type: 'release.recheck'; release: string; channel: string; target: string }
  | {
      type: 'recurring.finished';
      name: string;
      outcome: 'published' | 'skipped';
      reason: RecurringReason | null;
      sent: number;
    }
  | { type: 'recurring.failed'; name: string; reason: RecurringReason; paused: boolean }
  | {
      type: 'live.finished';
      /** The target, to link to; left out from before it was told of each target by itself. */
      target?: { channel: string; id: string } | null;
      name: string;
      outcome: 'sent' | 'partial' | 'skipped';
      /** Why nothing was sent, when it was the same for every target. */
      reason: LiveRunReason | DeliveryReason | null;
      records: number;
      targets: number;
      failed: number;
    }
  | {
      type: 'live.failed';
      target?: { channel: string; id: string } | null;
      name: string;
      reason: LiveRunReason | DeliveryReason | null;
      targets: number;
      paused: boolean;
    }
  | { type: 'job.failed'; job: string }
  | { type: 'channel.rejected'; channel: string; count: number }
  | {
      type: 'signal.alert';
      /** The title of the record, or of the first when there are several. */
      record: string;
      channel: string;
      kind: SignalKind;
      value: number | string;
      /** The value before, when the alert is about a change. */
      previous?: number;
      /** How many records crossed in one report. */
      count: number;
    }
  | {
      type: 'security.alert';
      event: 'login_locked' | 'refresh_token_reused' | 'api_token_new_location';
      user: string;
      ip: string | null;
      token: string | null;
    }
  | { type: 'audit.export_ready'; count: number }
  | { type: 'channel.issues_export_ready'; channel: string; count: number }
  | {
      type: 'taxonomy.new_version';
      /** The code of the tree that holds an earlier version. */
      tree: string;
      tree_label: string;
      version: string;
      /** The version the tree holds. */
      current: string;
    };

const JOB_NAMES: Record<string, MessageKey> = {
  'import.csv-values': 'job.import',
  'import.assets': 'job.import',
  'export.csv-values': 'job.export',
  'delivery.channel': 'job.delivery',
  'release.capture': 'job.release',
  'release.publication': 'job.release',
  'recurring.run': 'job.recurring',
  'live-delivery.run': 'job.liveDelivery',
  'workspace-publication.capture': 'job.workspacePublication',
  'workspace-publication.apply': 'job.workspacePublication',
  connector_run: 'job.connector',
  'translations.send': 'job.translation',
  'translations.poll': 'job.translation',
  'audit.export': 'job.auditExport',
  'channel-issues.export': 'job.channelIssuesExport',
  'taxonomy.import': 'job.taxonomyImport'
};

const labelText = (label: BulkLabel | string, translator: Translator) =>
  typeof label === 'string' ? label : bulkLabelText(label, translator);

/** The title and body of a notification, worded for one reader. */
export const notificationText = (
  params: NotificationParams,
  translator: Translator
): { title: string; body: string } => {
  const { t, format } = translator;
  switch (params.type) {
    case 'change.submitted':
      return {
        title: t('notification.proposed', {
          user: params.user ?? t('notification.someone'),
          record: params.record
        }),
        body: params.request
      };
    case 'run.submitted':
      return {
        title: t('notification.runProposed', {
          user: params.user ?? t('notification.someone'),
          count: params.count
        }),
        body: labelText(params.label, translator)
      };
    case 'rule.submitted':
      return {
        title: t('notification.ruleProposed', { rule: params.rule }),
        body: t('notification.ruleProposedBody')
      };
    case 'run.decided':
      return {
        title: t(
          params.decision === 'approve' ? 'notification.runApproved' : 'notification.runRejected',
          { user: params.user ?? t('notification.approver'), count: params.count }
        ),
        body: params.comment ? `${params.run}: ${params.comment}` : params.run
      };
    case 'run.handled':
      return {
        title: t('notification.bulkFinished', {
          label: labelText(params.label, translator),
          parts: [
            t('notification.runDone', { count: params.done }),
            ...(params.failed > 0 ? [t('notification.runNotDone', { count: params.failed })] : [])
          ].join(', ')
        }),
        body: t('notification.runHandledBody')
      };
    case 'change.approved':
    case 'change.rejected':
      return {
        title: t(
          params.type === 'change.approved' ? 'notification.approved' : 'notification.rejected',
          { user: params.user ?? t('notification.approver'), record: params.record }
        ),
        body: params.comment
      };
    case 'comment.mention':
    case 'comment.reply':
      return {
        title: t(
          params.type === 'comment.mention' ? 'notification.mentioned' : 'notification.replied',
          { user: params.user ?? t('notification.someone'), record: params.record }
        ),
        body: params.excerpt
      };
    case 'view.changed':
      return {
        title: t('notification.viewChanged', {
          view: params.view,
          total: params.total,
          changes: [
            params.added > 0 ? t('notification.viewAdded', { count: params.added }) : null,
            params.removed > 0 ? t('notification.viewRemoved', { count: params.removed }) : null
          ]
            .filter(part => part !== null)
            .join(', ')
        }),
        body: t('notification.viewBody')
      };
    case 'asset.rights_expiring':
      return {
        title:
          params.days === 0
            ? t('notification.rightsExpireToday', { asset: params.asset })
            : t('notification.rightsExpireIn', { asset: params.asset, count: params.days }),
        body: t('notification.rightsExpiringBody', { date: format.date(params.expires) })
      };
    case 'asset.rights_expired':
      return {
        title: t('notification.rightsExpired', { asset: params.asset }),
        body: t('notification.rightsExpiredBody', { date: format.date(params.expires) })
      };
    case 'asset.missing': {
      const counts = { found: params.found, count: params.required };
      return {
        title: t('notification.assetMissing', {
          record: params.record,
          role: params.role,
          channel: params.channel
        }),
        body:
          params.asset_kind === 'image'
            ? t('notification.assetMissingImages', counts)
            : params.asset_kind === 'video'
              ? t('notification.assetMissingVideos', counts)
              : t('notification.assetMissingDocuments', counts)
      };
    }
    case 'document.missing':
      return {
        title: t('notification.documentMissing', {
          record: params.record,
          role: params.role,
          channel: params.channel
        }),
        body: t('notification.documentMissingBody')
      };
    case 'document.expiring':
      return {
        title:
          params.days === 0
            ? t('notification.documentExpiresToday', {
                record: params.record,
                role: params.role
              })
            : t('notification.documentExpiresIn', {
                record: params.record,
                role: params.role,
                count: params.days
              }),
        body: t('notification.documentExpiringBody', {
          date: format.date(params.expires),
          channel: params.channel
        })
      };
    case 'document.expired':
      return {
        title: t('notification.documentExpired', { record: params.record, role: params.role }),
        body: t('notification.documentExpiredBody', {
          date: format.date(params.expires),
          channel: params.channel
        })
      };
    case 'bulk.finished':
      return {
        title: t('notification.bulkFinished', {
          label: labelText(params.label, translator),
          parts: [
            t('notification.bulkChanged', { count: params.changed }),
            ...(params.proposed
              ? [t('notification.bulkProposed', { count: params.proposed })]
              : []),
            ...(params.skipped > 0
              ? [t('notification.bulkSkipped', { count: params.skipped })]
              : []),
            ...(params.failed > 0
              ? [t('notification.bulkFailedRecords', { count: params.failed })]
              : [])
          ].join(', ')
        }),
        body: t('notification.bulkFinishedBody')
      };
    case 'job.failed':
      return {
        title: t('notification.jobFailed', { job: t(JOB_NAMES[params.job] ?? 'job.other') }),
        body: t('notification.jobFailedBody')
      };
    case 'channel.rejected':
      return {
        title: t('notification.channelRejected', { channel: params.channel, count: params.count }),
        body: t('notification.channelRejectedBody')
      };
    case 'signal.alert': {
      const kind = t(`notification.signalKind_${params.kind}`);
      const valueText = (value: number | string) =>
        typeof value === 'string'
          ? t(`notification.signalStatus_${value}` as MessageKey)
          : params.kind === 'return_rate'
            ? `${format.number(value * 100)} %`
            : format.number(value);
      const one = {
        record: params.record,
        channel: params.channel,
        kind,
        value: valueText(params.value)
      };
      const title = () => {
        if (params.count > 1) {
          return t('notification.signalAlertMany', {
            channel: params.channel,
            kind,
            count: params.count
          });
        }
        return params.previous === undefined
          ? t('notification.signalAlert', one)
          : t('notification.signalAlertChange', { ...one, previous: valueText(params.previous) });
      };
      return {
        title: title(),
        body: t(
          params.count > 1 ? 'notification.signalAlertManyBody' : 'notification.signalAlertBody'
        )
      };
    }
    case 'security.alert':
      return {
        title: t(`notification.security_${params.event}`, {
          user: params.user,
          token: params.token ?? ''
        }),
        body: params.ip
          ? t('notification.securityFrom', { ip: params.ip })
          : t('notification.securityBody')
      };
    case 'audit.export_ready':
      return {
        title: t('notification.auditExportReady', { count: params.count }),
        body: t('notification.auditExportReadyBody')
      };
    case 'channel.issues_export_ready':
      return {
        title: t('notification.issuesExportReady', {
          channel: params.channel,
          count: params.count
        }),
        body: t('notification.issuesExportReadyBody')
      };
    case 'taxonomy.new_version':
      return {
        title: t('notification.taxonomyNewVersion', { version: params.version }),
        body: t('notification.taxonomyNewVersionBody', {
          tree: params.tree_label,
          current: params.current
        })
      };
    case 'release.rollback':
      return {
        title: t('notification.rollbackTitle'),
        body: t(`notification.rollback_${params.outcome}`)
      };
    case 'release.approval':
      return {
        title: t('notification.releaseApproval', {
          release: params.release,
          channel: params.channel
        }),
        body: t('notification.releaseApprovalBody', { count: params.products })
      };
    case 'release.recheck':
      return {
        title: t('notification.releaseRecheck', {
          release: params.release,
          channel: params.channel
        }),
        body: t('notification.releaseRecheckBody', { target: params.target })
      };
    case 'recurring.finished':
      return {
        title: t(`notification.recurring_${params.outcome}`, { name: params.name }),
        body:
          params.reason === null
            ? t('notification.recurringSent', { count: params.sent })
            : t(`notification.recurringReason_${params.reason}`)
      };
    case 'recurring.failed':
      return {
        title: t(
          params.paused ? 'notification.recurring_paused' : 'notification.recurring_failed',
          { name: params.name }
        ),
        body: t(`notification.recurringReason_${params.reason}`)
      };
    case 'live.finished': {
      const sent = t('notification.liveSent', { count: params.records });
      const bodies = {
        sent,
        partial: `${sent} ${t('notification.liveTargetsFailed', { count: params.failed, total: params.targets })}`,
        skipped:
          params.reason === null
            ? t('notification.liveNothingSent')
            : t(`notification.liveReason_${params.reason}`)
      };
      return {
        title: t(`notification.live_${params.outcome}`, { name: params.name }),
        body: bodies[params.outcome]
      };
    }
    case 'live.failed':
      return {
        title: t(params.paused ? 'notification.live_paused' : 'notification.live_failed', {
          name: params.name
        }),
        body:
          params.reason === null
            ? t('notification.liveAllFailed', { count: params.targets })
            : t(`notification.liveReason_${params.reason}`)
      };
    case 'bulk.stopped':
      return {
        title: t('notification.bulkStopped', { label: labelText(params.label, translator) }),
        body: t('notification.bulkStoppedBody')
      };
  }
};

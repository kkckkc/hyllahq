/** What the server writes to people: emails, inbox notifications and the names of jobs. */
export const en = {
  email: {
    invite: {
      subject: '{{inviter}} invited you to {{workspace}}',
      title: 'Join {{workspace}}',
      invited: '{{inviter}} invited you to the {{workspace}} workspace in HyllaHQ.',
      validity:
        'The invite is valid until {{date}} and can be used once. If you were not expecting it, you can decline it from the link or ignore this email.',
      action: 'View the invite'
    },
    reset: {
      subject: 'Reset your HyllaHQ password',
      title: 'Reset your password',
      validity:
        'The link works for {{minutes, num}} minutes and only once. If you did not ask for it, ignore this email: your password is unchanged.',
      action: 'Choose a new password'
    },
    notification: {
      why: 'You get this because of your notification settings. Change them in your inbox.',
      action: 'Open in HyllaHQ'
    },
    digest: {
      subject_one: 'Your daily digest: {{count, num}} notification in {{workspace}}',
      subject_other: 'Your daily digest: {{count, num}} notifications in {{workspace}}',
      title: 'What happened in {{workspace}}',
      more_one: 'And {{count, num}} more notification in your inbox.',
      more_other: 'And {{count, num}} more notifications in your inbox.',
      action: 'Open your inbox'
    },
    changed: {
      subject: 'Your HyllaHQ password was changed',
      title: 'Your password was changed',
      notYou: 'If this was not you, reset your password now and tell your HyllaHQ administrator.'
    }
  },
  notification: {
    mentioned: '{{user}} mentioned you on {{record}}',
    replied: '{{user}} replied about {{record}}',
    commentHidden: 'A comment you can no longer see',
    rollbackTitle: 'Release rollback finished',
    rollback_published: 'Rollback delivery completed.',
    rollback_partial: 'Some rollback deliveries failed.',
    rollback_failed: 'Rollback delivery failed.',

    someone: 'Someone',
    approver: 'An approver',
    proposed: '{{user}} proposed changes to {{record}}',
    approved: '{{user}} approved your changes to {{record}}',
    rejected: '{{user}} rejected your changes to {{record}}',
    viewChanged: '“{{view}}”: {{changes}}, now {{total, num}}',
    viewAdded: '{{count, num}} added',
    viewRemoved: '{{count, num}} removed',
    viewBody: 'Records matching a saved view you watch have changed.',
    rightsExpireToday: 'Rights to {{asset}} expire today',
    rightsExpireIn_one: 'Rights to {{asset}} expire in {{count, num}} day',
    rightsExpireIn_other: 'Rights to {{asset}} expire in {{count, num}} days',
    rightsExpiringBody:
      'The last day of use is {{date}}. After it, the asset is no longer delivered to channels.',
    rightsExpired: 'Rights to {{asset}} expired',
    rightsExpiredBody:
      'The last day of use was {{date}}. The asset is held back from channel delivery.',
    documentMissing: '{{record}} has no {{role}} for {{channel}}',
    documentMissingBody: 'The record is held back from the channel until the document is linked.',
    documentExpiresToday: 'The {{role}} of {{record}} expires today',
    documentExpiresIn_one: 'The {{role}} of {{record}} expires in {{count, num}} day',
    documentExpiresIn_other: 'The {{role}} of {{record}} expires in {{count, num}} days',
    documentExpiringBody:
      'The last day of use is {{date}}. After it, the record is held back from {{channel}} unless another document replaces it.',
    documentExpired: 'The {{role}} of {{record}} has expired',
    documentExpiredBody:
      'The last day of use was {{date}}. The record is held back from {{channel}} until a valid document is linked.',
    bulkFinished: '{{label}}: {{parts}}',
    bulkChanged_one: '{{count, num}} record changed',
    bulkChanged_other: '{{count, num}} records changed',
    bulkSkipped: '{{count, num}} skipped',
    bulkFailedRecords: '{{count, num}} failed',
    bulkFinishedBody: 'Review what was changed and skipped on the Jobs page.',
    bulkStopped: '{{label}} stopped before it finished',
    bulkStoppedBody: 'Resume it on the Jobs page to apply the rest.',
    jobFailed: '{{job}} failed',
    jobFailedBody: 'See what went wrong on the Jobs page.',
    security_login_locked: 'Sign-in locked for {{user}} after failed attempts',
    security_refresh_token_reused: 'A used sign-in token of {{user}} was presented again',
    security_api_token_new_location: 'API token {{token}} of {{user}} used from a new address',
    securityFrom: 'From {{ip}}. See the audit log.',
    securityBody: 'See the audit log.',
    auditExportReady_one: 'Audit log export of {{count, num}} event is ready',
    auditExportReady_other: 'Audit log export of {{count, num}} events is ready',
    auditExportReadyBody: 'Download it from the audit log.',
    taxonomyNewVersion: 'Google has published a new taxonomy version, {{version}}',
    taxonomyNewVersionBody:
      'The tree {{tree}} holds version {{current}}. Import the new version to update it.',
    channelRejected_one: '{{channel}} rejected {{count, num}} record',
    channelRejected_other: '{{channel}} rejected {{count, num}} records',
    channelRejectedBody: 'The reasons are shown on each record.',
    signalKind_listing_status: 'listing status',
    signalKind_rating: 'rating',
    signalKind_review_count: 'review count',
    signalKind_search_rank: 'search rank',
    signalKind_return_rate: 'return rate',
    signalKind_content_score: 'content score',
    signalStatus_live: 'live',
    signalStatus_inactive: 'inactive',
    signalStatus_suppressed: 'suppressed',
    signalStatus_missing: 'missing',
    signalAlert: '{{record}}: {{kind}} is {{value}} in {{channel}}',
    signalAlertChange: '{{record}}: {{kind}} went from {{previous}} to {{value}} in {{channel}}',
    signalAlertBody: 'Open the record to see how it has developed.',
    signalAlertMany_other: '{{count, num}} records in {{channel}} have a worse {{kind}}',
    signalAlertManyBody: 'Open the first record, or filter the record list on the signal.'
  },
  job: {
    auditExport: 'Audit log export',
    taxonomyImport: 'Taxonomy import',
    bulkAction: 'Bulk action',
    delivery: 'Delivery',
    release: 'Release',
    workspacePublication: 'Publication between workspaces',
    connector: 'Connector run',
    translation: 'Translation job',
    other: 'Background job',
    export: 'Export',
    import: 'Import',
    assetFetch: 'Assets of {{file}}',
    replace_one: 'Replace “{{find}}” with “{{replace}}” on {{count, num}} record',
    replace_other: 'Replace “{{find}}” with “{{replace}}” on {{count, num}} records',
    set_one: 'Set {{attribute}} on {{count, num}} record',
    set_other: 'Set {{attribute}} on {{count, num}} records',
    fillEmpty_one: 'Fill empty {{attribute}} on {{count, num}} record',
    fillEmpty_other: 'Fill empty {{attribute}} on {{count, num}} records',
    aiGenerateContent_one: 'Generate content for {{count, num}} record',
    aiGenerateContent_other: 'Generate content for {{count, num}} records',
    aiClassify_one: 'Suggest classification for {{count, num}} record',
    aiClassify_other: 'Suggest classification for {{count, num}} records',
    aiExtract_one: 'Extract attributes for {{count, num}} record',
    aiExtract_other: 'Extract attributes for {{count, num}} records',
    aiTagAssets_one: 'Suggest tags for {{count, num}} image',
    aiTagAssets_other: 'Suggest tags for {{count, num}} images',
    undo: 'Undo: {{label}}'
  }
};

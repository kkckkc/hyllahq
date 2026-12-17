import { t } from '../i18n/i18n';
import type {
  ChangeRequest,
  ChangeRequestItem,
  ChangeRequestItemInput,
  ChangeRequestStatus
} from '@hyllahq/api-types/changeRequestsContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';

export const statusLabels: Record<ChangeRequestStatus, string> = {
  get draft() {
    return t('changes.statusDraft');
  },
  get pending() {
    return t('changes.statusPending');
  },
  get approved() {
    return t('changes.statusApproved');
  },
  get rejected() {
    return t('changes.statusRejected');
  },
  get withdrawn() {
    return t('changes.statusWithdrawn');
  }
};

export const viewLabels = {
  get awaiting() {
    return t('changes.viewAwaiting');
  },
  get mine() {
    return t('changes.viewMine');
  },
  get pending() {
    return t('changes.viewPending');
  },
  get suggestions() {
    return t('ai.suggestions');
  },
  get classifications() {
    return t('ai.classifications');
  },
  get tags() {
    return t('ai.suggestedTags');
  },
  get all() {
    return t('changes.viewAll');
  }
};

/** Where a value sits, or null when it is not scoped by locale or channel. */
export const itemScope = (item: Pick<ChangeRequestItem, 'locale' | 'channel'>) => {
  const parts = [
    item.locale === unscoped ? null : item.locale,
    item.channel === unscoped ? null : item.channel
  ].filter(part => part !== null);
  return parts.length === 0 ? null : parts.join(' · ');
};

/** The unsaved edits of a record as the items of a change request. */
export const itemsFromEdits = (
  edits: readonly {
    attributeId: string;
    locale: string;
    channel: string;
    change: { action: 'clear' } | { action: 'set'; value: unknown };
  }[]
): ChangeRequestItemInput[] =>
  edits.map(edit => ({
    attribute_id: edit.attributeId,
    locale: edit.locale,
    channel: edit.channel,
    value: edit.change.action === 'clear' ? null : edit.change.value
  }));

/** What a decision on the request needs the reviewer to know. */
export const reviewState = (request: Pick<ChangeRequest, 'items'>) => {
  const items = request.items ?? [];
  return {
    stale: items.filter(item => item.stale).length,
    refused: items.filter(item => item.error !== null).length
  };
};

import { t } from '../i18n/i18n';
import type {
  ChangeDecisionResult,
  ChangeRequest,
  ChangeRequestItem,
  ChangeRequestItemInput,
  ChangeRequestStatus
} from '@hyllahq/api-types/changeRequestsContract';
import { placeParts } from '../catalog/contentScope';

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

/** Why a request could not be decided together with others, and what to do about it. */
export const failureText = ({ reason, error }: ChangeDecisionResult) => {
  switch (reason) {
    case 'values_changed':
      return t('changes.failedValuesChanged');
    case 'structure_changed':
      return t('changes.structuralStale');
    case 'already_decided':
      return t('changes.failedAlreadyDecided');
    case 'not_found':
      return t('changes.failedNotFound');
    case 'not_allowed':
      return t('changes.failedNotAllowed');
    // Only the server knows what is wrong with the values
    case 'refused':
      return error ?? t('changes.failedUnexpectedly');
    default:
      return t('changes.failedUnexpectedly');
  }
};

/** Where a value sits, or null when it is not scoped by locale, catalog or channel. */
export const itemScope = (item: Pick<ChangeRequestItem, 'locale' | 'catalog' | 'channel'>) => {
  const parts = placeParts(item);
  return parts.length === 0 ? null : parts.join(' · ');
};

/** The unsaved edits of a record as the items of a change request. */
export const itemsFromEdits = (
  edits: readonly {
    attributeId: string;
    locale: string;
    catalog: string;
    channel: string;
    change: { action: 'clear' } | { action: 'set'; value: unknown };
  }[]
): ChangeRequestItemInput[] =>
  edits.map(edit => ({
    attribute_id: edit.attributeId,
    locale: edit.locale,
    catalog: edit.catalog,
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

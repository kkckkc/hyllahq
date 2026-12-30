import { isFeedFormat } from '@hyllahq/api-types/deliveriesContract';
import { DeliveryRuleEditor } from '../channels/DeliveryRuleEditor';
import { DeliveryTemplateEditor } from '../channels/DeliveryTemplateEditor';
import { FastPathFields } from '../channels/FastPathFields';
import type { TargetDraft } from './useTargetDraft';

/** What a delivery looks like, what it is checked for, and what is sent between deliveries. */
export const FileFields = ({ draft }: { draft: TargetDraft }) => {
  const { channel, format } = draft;
  return (
    <>
      {format !== 'amazon_listings' && (
        <DeliveryTemplateEditor
          channel={channel}
          rows={draft.columns}
          onChange={draft.setColumns}
          feed={
            isFeedFormat(format) || format === 'gdsn_xml'
              ? format
              : format === 'google_merchant'
                ? 'google_xml'
                : null
          }
        />
      )}
      <DeliveryRuleEditor rows={draft.rules} onChange={draft.setRules} />
      {draft.canFastPath && (
        <FastPathFields
          channel={channel}
          only={draft.offerFields}
          value={draft.fastPath}
          onChange={draft.setFastPath}
        />
      )}
    </>
  );
};

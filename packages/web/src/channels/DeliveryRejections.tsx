import type { DeliveryRejection } from '@hyllahq/api-types/deliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { DialogBody } from '@hyllahq/components/Dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { deliveryRejectionsQuery } from './deliveryQueries';
import { deliveryTypeLabel } from './deliveryRules';

export const reasonLabel = (reason: DeliveryRejection['reason']) => {
  switch (reason.code) {
    case 'required':
      return t('channels.deliveryRequiredReason');
    case 'type':
      return t('channels.deliveryTypeReason', { type: deliveryTypeLabel(reason.expected) });
    case 'max_length':
      return t('channels.deliveryLengthReason', { limit: reason.limit });
    case 'max_items':
      return t('channels.deliveryItemsReason', { limit: reason.limit });
    case 'allowed_values':
      return t('channels.deliveryAllowedReason');
    case 'format':
      return t('channels.deliveryFormatReason');
    case 'duplicate':
      return t('channels.deliveryDuplicateReason');
    case 'child':
      return t('channels.deliveryChildReason');
    case 'check':
      return reason.message;
    case 'refused':
      return t('channels.deliveryRefusedReason', { message: reason.message });
    case 'asset':
      return t(`channels.deliveryAsset_${reason.problem}`);
    case 'processing':
      return t('channels.deliveryProcessingReason', { message: reason.message });
  }
};

export const DeliveryRejections = ({
  workspace,
  channel,
  target,
  run,
  onBack
}: {
  workspace: string;
  channel: string;
  target: string;
  run: string;
  onBack: () => void;
}) => {
  const [offset, setOffset] = useState(0);
  const report = useQuery(deliveryRejectionsQuery(workspace, channel, target, run, offset));
  return (
    <DialogBody>
      <Button variant="ghost" tone="neutral" size="sm" onClick={onBack}>
        {t('channels.deliveryBackToHistory')}
      </Button>
      <h3>{t('channels.deliveryRejectionReport')}</h3>
      {report.isPending && <p role="status">{t('common.loading')}</p>}
      {report.error && <p role="alert">{errorMessage(report.error)}</p>}
      {report.data && (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('common.record')}</TableHead>
                <TableHead>{t('channels.deliveryExportedField')}</TableHead>
                <TableHead>{t('channels.deliveryRejectionReason')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.data.items.map(item => (
                <TableRow key={JSON.stringify([item.entity_id, item.field, item.reason])}>
                  <TableCell>{item.entity_id}</TableCell>
                  <TableCell>{item.field}</TableCell>
                  <TableCell>{reasonLabel(item.reason)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {offset > 0 && (
            <Button
              variant="ghost"
              tone="neutral"
              size="sm"
              onClick={() => setOffset(Math.max(0, offset - 50))}
            >
              {t('common.previous')}
            </Button>
          )}
          {report.data.next_offset !== null && (
            <Button
              variant="ghost"
              tone="neutral"
              size="sm"
              onClick={() => setOffset(report.data.next_offset ?? offset)}
            >
              {t('common.next')}
            </Button>
          )}
        </>
      )}
    </DialogBody>
  );
};

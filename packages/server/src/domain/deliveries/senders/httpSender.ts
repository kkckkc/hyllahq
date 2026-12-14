import { DeliveryError, scrubMessage } from '../deliveryErrors';
import { sendWebhook, webhookUrlProblem } from '../../webhooks/webhookSender';
import type { DeliverySender } from './deliverySender';

/** A client error means the request itself is refused; trying again with the same one cannot help. */
const isPermanentStatus = (status: number | null) =>
  status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429;

/**
 * Posts the file to the URL, signed as webhooks are with the secret of the target. The receiver
 * answers in the 2xx range for a delivery that went through.
 */
export const sendHttp: DeliverySender = async ({ config, secret, file, deliveryId, network }) => {
  const url = config.url ?? '';
  const problem = webhookUrlProblem(url, network);
  if (problem !== null) throw new DeliveryError(problem, true);

  const result = await sendWebhook(
    {
      url,
      secret,
      deliveryId,
      body: file.bytes.toString('utf8'),
      contentType: file.contentType
    },
    network
  );
  if (!result.succeeded) {
    throw new DeliveryError(
      scrubMessage(result.error ?? 'The delivery failed', [secret]),
      isPermanentStatus(result.statusCode)
    );
  }
};

import type { DeliveryConfig } from '@hyllahq/api-types/deliveriesContract';
import type { SendOptions } from '../../webhooks/webhookSender';
import type { DeliveryFile } from '../deliveryOutput';

/** What a sender delivers, and how it may reach the destination. */
export type DeliveryRequest = {
  config: DeliveryConfig;
  /** The credential of the target, decrypted. */
  secret: string;
  file: DeliveryFile;
  /** Identifies the delivery to the receiver, which can use it to ignore repeats. */
  deliveryId: string;
  network: SendOptions;
  signal: AbortSignal;
};

/** Delivers a file. Throws a `DeliveryError` when it does not go through. */
export type DeliverySender = (request: DeliveryRequest) => Promise<void>;

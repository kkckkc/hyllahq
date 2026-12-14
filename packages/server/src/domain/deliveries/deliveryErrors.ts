/** A delivery that did not go through. A permanent one cannot be helped by trying again. */
export class DeliveryError extends Error {
  constructor(
    message: string,
    readonly permanent = false
  ) {
    super(message);
    this.name = 'DeliveryError';
  }
}

const MAX_MESSAGE_LENGTH = 300;

/**
 * An error message that is safe to store and show: without the credentials of the delivery, which
 * a library may have included, and not too long.
 */
export const scrubMessage = (message: string, secrets: readonly (string | null | undefined)[]) => {
  let scrubbed = message;
  for (const secret of secrets) {
    if (secret) scrubbed = scrubbed.split(secret).join('***');
  }
  return scrubbed.replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE_LENGTH);
};

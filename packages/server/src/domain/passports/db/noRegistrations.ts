import type { RegistrationStatus } from '@hyllahq/api-types/passportRegistry';

/** The count of each status when there are no registrations. */
export const NO_REGISTRATIONS: Readonly<Record<RegistrationStatus, number>> = {
  queued: 0,
  submitted: 0,
  registered: 0,
  not_ready: 0,
  failed: 0
};

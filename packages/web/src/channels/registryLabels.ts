import type {
  RegistrationProblem,
  RegistrationStatus,
  RegistryEnvironment
} from '@hyllahq/api-types/passportRegistry';
import { t } from '../i18n/i18n';

export const registrationStatusLabel = (status: RegistrationStatus) =>
  t(`channels.registration_${status}`);

export const environmentLabel = (environment: RegistryEnvironment) =>
  t(`channels.registryEnvironment_${environment}`);

export const problemText = ({ kind, field, message }: RegistrationProblem) => {
  if (kind === 'registry') return message;
  if (kind === 'unpublished') return t('channels.registryProblemUnpublished');
  return t(
    kind === 'missing' ? 'channels.registryProblemMissing' : 'channels.registryProblemInvalid',
    { field: field ?? '' }
  );
};

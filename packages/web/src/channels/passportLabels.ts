import {
  ACCESS_LEVEL_POINTS,
  type PassportAccessLevel,
  type PassportAudience
} from '@hyllahq/api-types/passportAccess';
import { t } from '../i18n/i18n';

/** Who sees an attribute, with the point of Annex XIII it stands for. */
export const accessLevelLabel = (level: PassportAccessLevel) => {
  const name = t(`channels.passportLevel_${level}`);
  return level === 'public' ? name : `${name}, ${ACCESS_LEVEL_POINTS[level]}`;
};

export const audienceLabel = (audience: PassportAudience) =>
  t(`channels.passportAudience_${audience}`);

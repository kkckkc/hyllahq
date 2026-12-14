import type { EntityStatus } from '@hyllahq/api-types/entitiesContract';
import { t } from '../i18n/i18n';

export const statusLabel = (status: EntityStatus) => t(`common.status_${status}`);

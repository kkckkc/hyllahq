import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { aiContract } from './aiContract';
import { z } from 'zod';
import { catalogsContract } from './catalogsContract';
import { categoriesContract } from './categoriesContract';
import { channelsContract } from './channelsContract';
import { assetDeliveryContract } from './assetDeliveryContract';
import {
  passportContract,
  passportFilesContract,
  passportTemplatesContract
} from './passportContract';
import { assetLinksContract } from './assetLinksContract';
import { assetFilesContract, assetsContract } from './assetsContract';
import { damContract } from './damContract';
import { auditContract } from './auditContract';
import { archiveContract } from './archiveContract';
import { apiTokensContract } from './apiTokensContract';
import { attributesContract } from './attributesContract';
import { bulkActionsContract } from './bulkActionsContract';
import { authProtectedContract, authPublicContract } from './authContract';
import { devContract } from './devContract';
import { entitiesContract } from './entitiesContract';
import { eventsContract } from './eventsContract';
import { extensionsContract } from './extensionsContract';
import { externalIdentifiersContract } from './externalIdentifiersContract';
import { entityTypeDraftsContract, entityTypesContract } from './entityTypesContract';
import { completenessContract } from './completenessContract';
import { tasksContract } from './tasksContract';
import { commentsContract } from './commentsContract';
import { changeRequestsContract } from './changeRequestsContract';
import { conflictsContract } from './conflictsContract';
import { recurringContract } from './recurringContract';
import { liveDeliveriesContract } from './liveDeliveriesContract';
import { workspaceReleasesContract } from './workspaceReleasesContract';
import { releasesContract } from './releasesContract';
import { deliveriesContract } from './deliveriesContract';
import { historyContract } from './historyContract';
import { homeContract } from './homeContract';
import { jobsContract } from './jobsContract';
import { taxonomiesContract } from './taxonomiesContract';
import { transfersContract } from './transfersContract';
import { glossaryContract } from './glossaryContract';
import { translationsContract } from './translationsContract';
import { importSourcesContract } from './importSourcesContract';
import { invitesContract } from './invitesContract';
import { notificationsContract } from './notificationsContract';
import { membersContract } from './membersContract';
import { modelProposalContract } from './modelProposalContract';
import { modelTransferContract } from './modelTransferContract';
import { localesContract } from './localesContract';
import { anomaliesContract } from './anomaliesContract';
import { qualityContract } from './qualityContract';
import { readinessContract } from './readinessContract';
import { recordsContract } from './recordsContract';
import { etimContract } from './etimContract';
import { relationsContract } from './relationsContract';
import { rolesContract } from './rolesContract';
import { changePolicyContract } from './changePolicyContract';
import { rulesContract } from './rulesContract';
import { savedViewsContract } from './savedViewsContract';
import { serviceAccountsContract } from './serviceAccountsContract';
import { signalAlertsContract } from './signalAlertsContract';
import { supplierPortalContract } from './supplierPortalContract';
import { suppliersContract } from './suppliersContract';
import { signalsContract } from './signalsContract';
import { requirementsContract } from './requirementsContract';
import { usersContract } from './usersContract';
import { validationContract } from './validationContract';
import { valuesContract } from './valuesContract';
import { variantDefinitionsContract } from './variantDefinitionsContract';
import { externalConnectorsContract } from './externalConnectorsContract';
import { webhooksContract } from './webhooksContract';
import { workspacePublicationsContract } from './workspacePublicationsContract';
import { workspacesContract } from './workspacesContract';

export const healthContract = {
  health: oc
    .meta(access('public'))
    .route({ method: 'GET', path: '/health' })
    .output(z.object({ status: z.literal('ok') }))
};

export const publicContract = { ...healthContract, ...authPublicContract };

export const protectedContract = {
  ...authProtectedContract,
  ...apiTokensContract,
  ...usersContract,
  ...jobsContract,
  ...workspacesContract,
  ...membersContract,
  ...invitesContract,
  ...rolesContract,
  ...serviceAccountsContract,
  ...attributesContract,
  ...taxonomiesContract,
  ...entityTypesContract,
  ...entityTypeDraftsContract,
  ...entitiesContract,
  ...recordsContract,
  ...etimContract,
  ...valuesContract,
  ...changeRequestsContract,
  ...commentsContract,
  ...tasksContract,
  ...translationsContract,
  ...glossaryContract,
  ...conflictsContract,
  ...externalIdentifiersContract,
  ...variantDefinitionsContract,
  ...catalogsContract,
  ...channelsContract,
  ...deliveriesContract,
  ...releasesContract,
  ...liveDeliveriesContract,
  ...workspaceReleasesContract,
  ...recurringContract,
  ...archiveContract,
  ...localesContract,
  ...categoriesContract,
  ...relationsContract,
  ...requirementsContract,
  ...rulesContract,
  ...changePolicyContract,
  ...validationContract,
  ...completenessContract,
  ...homeContract,
  ...readinessContract,
  ...signalsContract,
  ...signalAlertsContract,
  ...suppliersContract,
  ...supplierPortalContract,
  ...qualityContract,
  ...anomaliesContract,
  ...auditContract,
  ...historyContract,
  ...transfersContract,
  ...bulkActionsContract,
  ...importSourcesContract,
  ...eventsContract,
  ...webhooksContract,
  ...externalConnectorsContract,
  ...assetsContract,
  ...damContract,
  ...assetLinksContract,
  ...assetDeliveryContract,
  ...passportContract,
  ...passportFilesContract,
  ...passportTemplatesContract,
  ...assetFilesContract,
  ...notificationsContract,
  ...savedViewsContract,
  ...extensionsContract,
  ...aiContract,
  ...modelTransferContract,
  ...modelProposalContract,
  ...workspacePublicationsContract
};

// Dev routes use their own local-access and developer-key checks instead of normal user sessions.
export const contract = {
  ...publicContract,
  ...devContract,
  ...protectedContract
};

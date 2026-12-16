import {
  ASSET_FETCH_JOB_TYPE,
  assetFetchPayloadSchema
} from '@hyllahq/api-types/transfersContract';

/** What the run that fetches the files of an import is; an import queues it when it is done. */
export const assetFetchDefinition = {
  type: ASSET_FETCH_JOB_TYPE,
  payloadSchema: assetFetchPayloadSchema
};

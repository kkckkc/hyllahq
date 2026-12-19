import type { GdsnSettings } from '@hyllahq/api-types/gdsn';

/** The GDSN settings of a target as the form holds them. */
export type GdsnDraft = {
  informationProviderGln: string;
  informationProviderName: string;
  dataPoolGln: string;
  targetMarket: string;
  recipients: string;
  additionalLocales: string[];
  relationType: string;
  quantityField: string;
  responsePath: string;
};

export const gdsnDraftOf = (settings: GdsnSettings | null): GdsnDraft => ({
  informationProviderGln: settings?.information_provider_gln ?? '',
  informationProviderName: settings?.information_provider_name ?? '',
  dataPoolGln: settings?.data_pool_gln ?? '',
  targetMarket: settings?.target_market ?? '',
  recipients: settings?.recipient_glns.join(', ') ?? '',
  additionalLocales: settings?.additional_locales ?? [],
  relationType: settings?.hierarchy?.relation_type ?? '',
  quantityField: settings?.hierarchy?.quantity_field ?? '',
  responsePath: settings?.response_path ?? ''
});

/** Responses are fetched over SFTP only, so another method keeps no directory. */
export const gdsnSettingsOf = (draft: GdsnDraft, sftp: boolean): GdsnSettings => ({
  information_provider_gln: draft.informationProviderGln.trim(),
  information_provider_name: draft.informationProviderName.trim(),
  data_pool_gln: draft.dataPoolGln.trim(),
  target_market: draft.targetMarket.trim(),
  recipient_glns: draft.recipients.split(/[\s,;]+/).filter(Boolean),
  additional_locales: draft.additionalLocales,
  hierarchy:
    draft.relationType === ''
      ? null
      : { relation_type: draft.relationType, quantity_field: draft.quantityField },
  response_path: sftp && draft.responsePath.trim() !== '' ? draft.responsePath.trim() : null
});

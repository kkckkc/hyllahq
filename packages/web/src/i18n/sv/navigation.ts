import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const navigation: Translation<typeof en.navigation> = {
  home: 'Start',
  dataQuality: 'Datakvalitet',
  importExport: 'Import och export',
  publishing: 'Publicering',
  unitWaiting: 'väntar på dig',
  pagesOf: 'Sidor i {{group}}',
  collapseSidebar: 'Fäll in sidofältet',
  expandSidebar: 'Fäll ut sidofältet',
  manage: 'Hantera',
  keywordsInbox: 'aviseringar notiser',
  keywordsChannels: 'katalog sortiment distribution',
  keywordsQuality: 'datakvalitet fullständighet obligatoriska värden innehållspoäng',
  keywordsSpelling: 'stavningskontroll rättstavning ordlista godkända ord',
  keywordsTranslations: 'översätt språk inaktuell saknas',
  keywordsImportExport: 'ladda upp ned csv excel bmecat källor historik jobb importera exportera',
  keywordsJobs: 'massåtgärder importer exporter förlopp',
  keywordsLanguages: 'språk översättning',
  keywordsGlossary: 'terminologi termer översätta',
  keywordsMembers: 'åtkomst behörigheter',
  keywordsSuggestModel: 'ai datamodell exempelfil',
  keywordsCopyModel: 'export import flytta arbetsyta konfiguration',
  keywordsSharedWorkspaces: 'publicera ta emot uppströms härledd franchise',
  keywordsAuditLog: 'historik',
  keywordsSystemJobs: 'scheman servrar'
};

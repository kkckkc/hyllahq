import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { TemplateLimit } from '@hyllahq/api-types/templateLimit';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ChannelSettingsDialog } from '../channels/ChannelSettingsDialog';
import { ChannelTemplateFields } from '../channels/ChannelTemplateFields';
import {
  type ColumnRow,
  type ExportField,
  fieldNames,
  shownTemplate,
  storedTemplate
} from '../channels/deliveryTemplateDraft';
import { SamplePreview } from '../channels/SamplePreview';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { limitDraft, limitOf } from '../lib/templateLimitDraft';
import { TemplateLimitFields } from '../lib/TemplateLimitFields';
import { fieldPlaceholderOf, fieldTemplateProblem, listsHint } from '../lib/templateProblem';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** Composes the text of a column from the fields of the channel. */
export const ColumnTemplateDialog = ({
  column,
  row,
  channel,
  locale,
  fields,
  onSave,
  onClose
}: {
  /** What the column is called, or its number while it has no name */
  column: string;
  row: ColumnRow;
  channel: Channel;
  /** The language the target is sent in */
  locale: string;
  fields: readonly ExportField[];
  onSave: (change: Pick<ColumnRow, 'template' | 'limit'>) => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const locales = useQuery(localesQuery(workspace));
  const [text, setText] = useState(() => shownTemplate(row.template, fields));
  const [limit, setLimit] = useState(() => limitDraft(row.limit ?? undefined));
  const names = fieldNames(fields);
  const readable = fields.map(({ key, type, config }) => ({
    code: names.get(key)!,
    type,
    config
  }));
  const placeholders = readable.flatMap(field => fieldPlaceholderOf(field) ?? []);
  const isEmpty = text.trim() === '';
  const problem = isEmpty ? null : fieldTemplateProblem(text, readable);
  const most = limitOf(limit);
  const saved: { template: string; limit?: TemplateLimit } | null =
    isEmpty || problem !== null || most === null
      ? null
      : { template: storedTemplate(text.trim(), fields), ...most };
  return (
    <ChannelSettingsDialog
      size="lg"
      title={t('targets.templateOf', { column })}
      description={t('targets.templateText')}
      problem={problem}
      error={null}
      disabled={saved === null}
      confirm={t('targets.applyValues')}
      onSubmit={() => saved && onSave({ template: saved.template, limit: saved.limit ?? null })}
      onClose={onClose}
    >
      <ChannelTemplateFields
        texts={{ '': text }}
        locales={[]}
        placeholders={placeholders}
        hint={`${t('targets.templateHint', {
          example: '{brand} {name}[ - {color}]',
          quoted: '{"Item name"}'
        })} ${listsHint()}`}
        onChange={texts => setText(texts[''] ?? '')}
      />
      <TemplateLimitFields limit={limit} onChange={setLimit} />
      <SamplePreview
        queryKey={['channels', workspace, channel.code, 'columnPreview']}
        asked={saved && { ...saved, locale }}
        fetch={asked =>
          api.deliveries.previewColumn({ workspace, channel: channel.code, ...asked })
        }
        language={
          locale === ''
            ? undefined
            : (locales.data?.find(({ code }) => code === locale)?.label ?? locale)
        }
        sizes
        max={saved?.limit?.max}
      />
    </ChannelSettingsDialog>
  );
};

import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { api } from '../lib/apiClient';
import { limitOf } from '../lib/templateLimitDraft';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  cleanMappings,
  cleanTemplates,
  type FieldKind,
  type MappingDraft,
  mappingProblem,
  type TemplateDraft
} from './channelDraft';
import { SamplePreview } from './SamplePreview';

/** Any name does, as the field may not have one yet. */
const NAME = 'preview';

type Asked = Pick<
  Parameters<typeof api.channels.previewField>[0],
  'locale' | 'replaces' | 'mapping' | 'template'
>;

/** What the field would hold for a few records, as it is filled in now. */
export const ChannelFieldPreview = ({
  channel,
  locales,
  replaces,
  kind,
  mapping,
  template,
  attributes
}: {
  channel: Channel;
  locales: readonly Locale[];
  /** The name of the saved field that is changed; null for a new one */
  replaces: string | null;
  kind: FieldKind;
  mapping: MappingDraft;
  template: TemplateDraft;
  attributes: readonly Attribute[];
}) => {
  const workspace = useWorkspaceId();
  const locale = channel.locale_codes[0];
  const known = new Set(locales.map(({ code }) => code));
  const mappings = kind === 'mapping' ? [{ ...mapping, target_field: NAME }] : [];
  const templates = kind === 'template' ? [{ ...template, target_field: NAME }] : [];
  const [one] = cleanMappings(mappings, attributes, known);
  const [text] = cleanTemplates(templates, known);
  const valid =
    (one !== undefined || text !== undefined) &&
    mappingProblem(mappings, templates, attributes) === null;
  const asked: Asked = {
    ...(locale !== undefined && { locale }),
    replaces,
    ...(one && { mapping: one }),
    ...(text && { template: text })
  };

  return (
    <SamplePreview
      queryKey={['channels', workspace, channel.code, 'fieldPreview']}
      asked={valid ? asked : null}
      fetch={field => api.channels.previewField({ workspace, channel: channel.code, ...field })}
      language={
        locale === undefined
          ? undefined
          : (locales.find(({ code }) => code === locale)?.label ?? locale)
      }
      sizes={kind === 'template'}
      max={kind === 'template' ? limitOf(template.limit)?.limit?.max : undefined}
    />
  );
};

import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  cleanMappings,
  cleanTemplates,
  DEFAULT,
  emptyMapping,
  emptyTemplate,
  mappingDraft,
  mappingProblem,
  templateDraft,
  withField
} from './channelDraft';
import { ChannelMappingFields } from './ChannelMappingFields';
import { ChannelSettingsDialog } from './ChannelSettingsDialog';
import { ChannelTemplateFields } from './ChannelTemplateFields';
import { deliveriesQuery } from './deliveryQueries';
import { usesField } from './deliveryTemplateDraft';
import { passportQuery } from './passportQueries';
import { useSaveChannel } from './useSaveChannel';

type FieldDialogProps = {
  channel: Channel;
  locales: Locale[];
  /** The name of the field that is changed; null to add one */
  field: string | null;
  onClose: () => void;
};

const codesOf = (locales: readonly Locale[]) => new Set(locales.map(locale => locale.code));

/** The locales of the channel, and any other that already has an override. */
const overridable = (channel: Channel, locales: Locale[], overrides: object) => {
  const codes = new Set([...channel.locale_codes, ...Object.keys(overrides)]);
  return locales.filter(locale => codes.has(locale.code));
};

/** Gives an attribute a name in the channel, and values of its own there. */
export const ChannelMappingDialog = ({ channel, locales, field, onClose }: FieldDialogProps) => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const passport = useQuery(passportQuery(workspace, channel.code));
  const [saved] = useState(() => channel.attribute_mappings.map(mappingDraft));
  const [draft, setDraft] = useState(
    () => saved.find(mapping => mapping.target_field === field) ?? emptyMapping()
  );
  const save = useSaveChannel(channel.code, onClose);
  const all = attributes.data ?? [];
  const mappings = withField(saved, field, draft);
  // An attribute is mapped once
  const taken = new Set(
    saved.filter(one => one.target_field !== field).map(one => one.attribute_id)
  );
  const own = saved.find(one => one.target_field === field)?.attribute_id;
  const complete = draft.attribute_id !== '' && draft.target_field.trim() !== '';

  return (
    <ChannelSettingsDialog
      title={t(field === null ? 'channels.addMapping' : 'channels.editMapping')}
      description={t('channels.mappingText')}
      problem={
        complete && attributes.data
          ? mappingProblem(mappings, channel.templates.map(templateDraft), attributes.data)
          : null
      }
      error={save.error ?? attributes.error}
      // Settings are judged by the types of their attributes
      disabled={save.isPending || !attributes.data || !complete}
      confirm={t(field === null ? 'common.add' : 'common.save')}
      onSubmit={() =>
        save.mutate({ attribute_mappings: cleanMappings(mappings, all, codesOf(locales)) })
      }
      onClose={onClose}
    >
      <ChannelMappingFields
        draft={draft}
        attributes={all.filter(({ id, archived }) => id === own || (!archived && !taken.has(id)))}
        locales={overridable(channel, locales, draft.maps)}
        passport={passport.data?.enabled === true}
        onChange={setDraft}
      />
    </ChannelSettingsDialog>
  );
};

/** Composes a field of the channel from attribute values. */
export const ChannelTemplateDialog = ({ channel, locales, field, onClose }: FieldDialogProps) => {
  const attributes = useQuery(attributesQuery(useWorkspaceId()));
  const [saved] = useState(() => channel.templates.map(templateDraft));
  const [draft, setDraft] = useState(
    () => saved.find(template => template.target_field === field) ?? emptyTemplate()
  );
  const save = useSaveChannel(channel.code, onClose);
  const templates = withField(saved, field, draft);
  const complete = draft.target_field.trim() !== '' && (draft.texts[DEFAULT] ?? '').trim() !== '';

  return (
    <ChannelSettingsDialog
      title={t(field === null ? 'channels.addTemplate' : 'channels.editTemplate')}
      description={t('channels.templateText')}
      problem={
        complete && attributes.data
          ? mappingProblem(channel.attribute_mappings.map(mappingDraft), templates, attributes.data)
          : null
      }
      error={save.error ?? attributes.error}
      disabled={save.isPending || !attributes.data || !complete}
      confirm={t(field === null ? 'common.add' : 'common.save')}
      onSubmit={() => save.mutate({ templates: cleanTemplates(templates, codesOf(locales)) })}
      onClose={onClose}
    >
      <ChannelTemplateFields
        draft={draft}
        locales={overridable(channel, locales, draft.texts)}
        onChange={setDraft}
      />
    </ChannelSettingsDialog>
  );
};

/** Asks before a field is taken out of the channel. */
export const RemoveFieldDialog = ({
  channel,
  kind,
  field,
  onClose
}: {
  channel: Channel;
  kind: 'mapping' | 'template';
  field: string;
  onClose: () => void;
}) => {
  const save = useSaveChannel(channel.code, onClose);
  const targets = useQuery(deliveriesQuery(useWorkspaceId(), channel.code));
  const using = (targets.data ?? []).filter(target => usesField(target, field));
  const names = format().list(using.map(({ name }) => name));
  const others = <T extends { target_field: string }>(fields: readonly T[]) =>
    fields.filter(one => one.target_field !== field);
  return (
    <ConfirmDialog
      open
      title={t('channels.removeField', { field })}
      description={[
        t(kind === 'mapping' ? 'channels.removeMappingText' : 'channels.removeTemplateText'),
        ...(using.length === 0
          ? []
          : [
              t(kind === 'mapping' ? 'channels.removeMappingUsed' : 'channels.removeTemplateUsed', {
                targets: names
              })
            ])
      ].join(' ')}
      error={save.error ? errorMessage(save.error) : undefined}
      // What it says of the targets is to be known before it is confirmed
      pending={save.isPending || targets.isPending}
      confirmLabel={t('common.remove')}
      onConfirm={() =>
        save.mutate(
          kind === 'mapping'
            ? { attribute_mappings: others(channel.attribute_mappings) }
            : { templates: others(channel.templates) }
        )
      }
      onClose={onClose}
    />
  );
};

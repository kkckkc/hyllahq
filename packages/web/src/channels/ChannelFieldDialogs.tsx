import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { Note } from '../lib/Note';
import { templateProblem } from '../lib/templateProblem';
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

/** Tells which targets are sent everything again, as a field in their files gets another name. */
const SendsAgain = ({ channel, renames }: { channel: Channel; renames: boolean }) => {
  const targets = useQuery(deliveriesQuery(useWorkspaceId(), channel.code));
  const names = (targets.data ?? [])
    .filter(({ send, output_template }) => send === 'changes' && output_template === null)
    .map(({ name }) => name);
  return (
    <div role="status">
      {renames && names.length > 0 && (
        <Note>{t('channels.fieldSendsAgain', { targets: format().list(names) })}</Note>
      )}
    </div>
  );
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
      <SendsAgain
        channel={channel}
        renames={complete && (draft.target_field.trim() !== field || draft.attribute_id !== own)}
      />
    </ChannelSettingsDialog>
  );
};

/** As many attributes as can be looked over at a glance. */
const MOST_OFFERED = 8;

/** Composes a field of the channel from attribute values. */
export const ChannelTemplateDialog = ({ channel, locales, field, onClose }: FieldDialogProps) => {
  const attributes = useQuery(attributesQuery(useWorkspaceId()));
  const [saved] = useState(() => channel.templates.map(templateDraft));
  const [draft, setDraft] = useState(
    () => saved.find(template => template.target_field === field) ?? emptyTemplate()
  );
  const save = useSaveChannel(channel.code, onClose);
  const templates = withField(saved, field, draft);
  const all = attributes.data ?? [];
  // Those the channel sends already come to mind first; the others can be typed
  const offered = channel.attribute_mappings
    .flatMap(({ attribute_id }) => all.find(({ id }) => id === attribute_id)?.code ?? [])
    .filter(code => templateProblem(`{${code}}`, all) === null)
    .slice(0, MOST_OFFERED);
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
        codes={offered}
        onChange={setDraft}
      />
      <SendsAgain
        channel={channel}
        renames={field !== null && complete && draft.target_field.trim() !== field}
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
  const columnsOf = ({ output_template }: DeliveryTarget) =>
    (output_template ?? [])
      .filter(({ source }) => source.type === 'field' && source.field === field)
      .map(({ name }) => name);
  const others = <T extends { target_field: string }>(fields: readonly T[]) =>
    fields.filter(one => one.target_field !== field);
  return (
    <AlertDialog open onOpenChange={open => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogTitle>{t('channels.removeField', { field })}</AlertDialogTitle>
        <AlertDialogDescription>
          {t(kind === 'mapping' ? 'channels.removeMappingText' : 'channels.removeTemplateText')}
        </AlertDialogDescription>
        {targets.data && using.length === 0 && <Note>{t('channels.removeUnused')}</Note>}
        {using.length > 0 && (
          <>
            <Note tone={kind === 'mapping' ? 'info' : 'warn'}>
              {t(
                kind === 'mapping' ? 'channels.removeMappingUsed' : 'channels.removeTemplateUsed',
                {
                  count: using.length
                }
              )}
            </Note>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('targets.deliveryTarget')}</TableHead>
                  <TableHead>{t('channels.usedAsColumn')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {using.map(target => (
                  <TableRow key={target.id}>
                    <TableCell>{target.name}</TableCell>
                    <TableCell>{columnsOf(target).join(', ') || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        )}
        {/* An attribute without a name is sent under its code */}
        <SendsAgain channel={channel} renames={kind === 'mapping'} />
        {save.error && (
          <Note tone="bad" role="alert">
            {errorMessage(save.error)}
          </Note>
        )}
        <AlertDialogActions>
          <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
          <DialogConfirm
            destructive
            // What it says of the targets is to be known before it is confirmed
            disabled={save.isPending || targets.isPending}
            onClick={() =>
              save.mutate(
                kind === 'mapping'
                  ? { attribute_mappings: others(channel.attribute_mappings) }
                  : { templates: others(channel.templates) }
              )
            }
          >
            {t('common.remove')}
          </DialogConfirm>
        </AlertDialogActions>
      </AlertDialogContent>
    </AlertDialog>
  );
};

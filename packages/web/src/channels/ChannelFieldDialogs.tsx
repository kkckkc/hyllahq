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
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { Note } from '../lib/Note';
import { TemplateLimitFields } from '../lib/TemplateLimitFields';
import { listsHint, templateProblem } from '../lib/templateProblem';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  cleanMappings,
  cleanTemplates,
  DEFAULT,
  emptyMapping,
  emptyTemplate,
  type FieldKind,
  mappingDraft,
  mappingProblem,
  templateDraft,
  withDraft
} from './channelDraft';
import { ChannelFieldPreview } from './ChannelFieldPreview';
import { ChannelMappingFields } from './ChannelMappingFields';
import { ChannelSettingsDialog } from './ChannelSettingsDialog';
import styles from './ChannelsPage.module.css';
import { ChannelTemplateFields } from './ChannelTemplateFields';
import { deliveriesQuery } from './deliveryQueries';
import { fieldsOfColumn, usesField } from './deliveryTemplateDraft';
import { passportQuery } from './passportQueries';
import { useSaveChannel } from './useSaveChannel';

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

/** As many attributes as can be looked over at a glance. */
const MOST_OFFERED = 8;

/** Adds a field to the channel or changes one: its name there, and where its value comes from. */
export const ChannelFieldDialog = ({
  channel,
  locales,
  original,
  onClose
}: {
  channel: Channel;
  locales: Locale[];
  /** The field that is changed; null to add one */
  original: { kind: FieldKind; field: string } | null;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const passport = useQuery(passportQuery(workspace, channel.code));
  const [saved] = useState(() => ({
    mappings: channel.attribute_mappings.map(mappingDraft),
    templates: channel.templates.map(templateDraft)
  }));
  const own =
    original?.kind === 'mapping'
      ? saved.mappings.find(one => one.target_field === original.field)
      : undefined;
  const [kind, setKind] = useState<FieldKind>(original?.kind ?? 'mapping');
  const [name, setName] = useState(original?.field ?? '');
  // Each is kept while the other is looked at
  const [mapping, setMapping] = useState(() => own ?? emptyMapping());
  const [template, setTemplate] = useState(
    () =>
      (original?.kind === 'template' &&
        saved.templates.find(one => one.target_field === original.field)) ||
      emptyTemplate()
  );
  const save = useSaveChannel(channel.code, onClose);
  const source = useId();
  const all = attributes.data ?? [];
  const fields = withDraft(
    saved,
    original,
    kind === 'mapping'
      ? { kind, mapping: { ...mapping, target_field: name } }
      : { kind, template: { ...template, target_field: name } }
  );
  // An attribute is mapped once
  const taken = new Set(saved.mappings.filter(one => one !== own).map(one => one.attribute_id));
  const sent = new Set(channel.attribute_mappings.map(({ attribute_id }) => attribute_id));
  // Those the channel sends already come to mind first; the others can be typed
  const offered = [
    ...channel.attribute_mappings.flatMap(({ attribute_id }) =>
      all.filter(({ id }) => id === attribute_id)
    ),
    ...all.filter(({ id, archived }) => !archived && !sent.has(id))
  ]
    .map(({ code }) => code)
    .filter(code => templateProblem(`{${code}}`, all) === null)
    .slice(0, MOST_OFFERED);
  const named = name.trim() !== '';
  const complete =
    named &&
    (kind === 'mapping'
      ? mapping.attribute_id !== ''
      : (template.texts[DEFAULT] ?? '').trim() !== '');
  const renamed = name.trim() !== original?.field;
  const renames =
    complete &&
    (kind === 'mapping'
      ? renamed || mapping.attribute_id !== own?.attribute_id
      : original !== null && (renamed || original.kind === 'mapping'));
  const kinds = [
    { value: 'mapping', title: t('channels.fromAttribute'), text: t('channels.fromAttributeText') },
    { value: 'template', title: t('channels.fromTemplate'), text: t('channels.fromTemplateText') }
  ] as const;

  return (
    <ChannelSettingsDialog
      size="lg"
      title={
        original === null
          ? t('channels.addField')
          : t('channels.editFieldNamed', { field: original.field })
      }
      description={t('channels.fieldText')}
      problem={
        complete && attributes.data
          ? mappingProblem(fields.mappings, fields.templates, attributes.data)
          : null
      }
      error={save.error ?? attributes.error}
      // Settings are judged by the types of their attributes
      disabled={save.isPending || !attributes.data || !complete}
      confirm={t(original === null ? 'channels.addField' : 'common.save')}
      onSubmit={() => {
        const changes = (one: FieldKind) => kind === one || original?.kind === one;
        save.mutate({
          ...(changes('mapping') && {
            attribute_mappings: cleanMappings(fields.mappings, all, codesOf(locales))
          }),
          ...(changes('template') && {
            templates: cleanTemplates(fields.templates, codesOf(locales))
          })
        });
      }}
      onClose={onClose}
    >
      <div className={kind === 'template' ? styles.nameAndLimit : undefined}>
        <Field>
          <FieldLabel>{t('channels.fieldNameInTheChannel')}</FieldLabel>
          <Input
            // Otherwise the browser suggests what was typed in other forms
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={t('channels.fieldNameExample')}
            value={name}
            onChange={event => setName(event.target.value)}
          />
          <FieldDescription>{t('channels.fieldNameHint')}</FieldDescription>
        </Field>
        {kind === 'template' && (
          <TemplateLimitFields
            limit={template.limit}
            onChange={limit => setTemplate({ ...template, limit })}
          />
        )}
      </div>
      <div className={styles.links}>
        <span id={source}>{t('channels.valueComesFrom')}</span>
        <div role="radiogroup" aria-labelledby={source} className={styles.modes}>
          {kinds.map(({ value, title, text }) => (
            <label key={value} className={styles.mode}>
              <input
                type="radio"
                name={source}
                value={value}
                checked={kind === value}
                onChange={() => setKind(value)}
              />
              <span>
                <strong>{title}</strong>
                <span className={styles.code}>{text}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
      {kind === 'mapping' ? (
        <ChannelMappingFields
          draft={mapping}
          attributes={all.filter(
            ({ id, archived }) => id === own?.attribute_id || (!archived && !taken.has(id))
          )}
          locales={overridable(channel, locales, mapping.maps)}
          passport={passport.data?.enabled === true}
          onChange={setMapping}
        />
      ) : (
        <ChannelTemplateFields
          texts={template.texts}
          locales={overridable(channel, locales, template.texts)}
          placeholders={offered.map(code => `{${code}}`)}
          hint={`${t('channels.templateHint', { example: '{brand} {name}[ - {color}]' })} ${listsHint()}`}
          onChange={texts => setTemplate({ ...template, texts })}
        />
      )}
      {attributes.data && (
        <ChannelFieldPreview
          channel={channel}
          locales={locales}
          replaces={original?.field ?? null}
          kind={kind}
          mapping={mapping}
          template={template}
          attributes={attributes.data}
        />
      )}
      <SendsAgain channel={channel} renames={renames} />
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
  kind: FieldKind;
  field: string;
  onClose: () => void;
}) => {
  const save = useSaveChannel(channel.code, onClose);
  const targets = useQuery(deliveriesQuery(useWorkspaceId(), channel.code));
  const using = (targets.data ?? []).filter(target => usesField(target, field));
  const columnsOf = ({ output_template }: DeliveryTarget) =>
    (output_template ?? [])
      .filter(column => fieldsOfColumn(column).includes(field))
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

import type { Channel, ChannelAttributeMapping } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { Button } from '@hyllahq/components/Button';
import { MoreIcon, TrashIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Fragment, useState } from 'react';
import { attributesQuery } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { useRequirementOwners } from '../entities/channelRequirements';
import { t } from '../i18n/i18n';
import { Pill } from '../lib/Pill';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelBlock } from './ChannelBlock';
import {
  ChannelMappingDialog,
  ChannelTemplateDialog,
  RemoveFieldDialog
} from './ChannelFieldDialogs';
import styles from './ChannelOverview.module.css';
import { usesField } from './deliveryTemplateDraft';
import { mappingWords, templateWords } from './channelSummary';

/** How many fields are listed until all are asked for. */
const SHOWN = 10;

type Kind = 'mapping' | 'template';
type Open =
  | { action: 'edit'; kind: Kind; field: string | null }
  | { action: 'remove'; kind: Kind; field: string };

/** Whether values of the attribute have names of their own in the channel. */
const hasValueNames = ({ value_map, locale_value_maps }: ChannelAttributeMapping) =>
  [value_map, ...Object.values(locale_value_maps)].some(map => Object.keys(map).length > 0);

/** The delivery targets that a field goes to by its name. */
const UsedBy = ({ channel, targets }: { channel: string; targets: readonly DeliveryTarget[] }) => {
  const workspace = useWorkspaceId();
  if (targets.length === 0) return <span className={styles.note}>{t('channels.notUsed')}</span>;
  return targets.map(({ id, name }, index) => (
    <Fragment key={id}>
      {index > 0 && ', '}
      <Link
        to="/$workspace/channels/$channel/targets/$id"
        params={{ workspace, channel, id }}
        className={styles.textLink}
      >
        {name}
      </Link>
    </Fragment>
  ));
};

/** The fields of a channel that have a name of their own, and where their values come from. */
export const ChannelMappings = ({
  channel,
  locales,
  targets
}: {
  channel: Channel;
  /** Undefined until they are loaded */
  locales: Locale[] | undefined;
  /** Where it is delivered; undefined until that is known */
  targets: readonly DeliveryTarget[] | undefined;
}) => {
  const canEdit = useCan('schema.edit');
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const { owners } = useRequirementOwners(channel.code);
  const required = new Set(owners.flatMap(owner => owner.attributeIds));
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  const localeLabel = (code: string) =>
    locales?.find(locale => locale.code === code)?.label ?? code;
  const fields = [
    ...channel.attribute_mappings.map(mapping => ({
      kind: 'mapping' as const,
      label: hasValueNames(mapping) ? t('channels.fromValueNames') : t('common.attribute'),
      tone: hasValueNames(mapping) ? ('special' as const) : undefined,
      required: required.has(mapping.attribute_id),
      field: mapping.target_field,
      from:
        attributes.data?.find(attribute => attribute.id === mapping.attribute_id)?.label ??
        mapping.attribute_id,
      words: mappingWords(mapping, localeLabel)
    })),
    ...channel.templates.map(template => ({
      kind: 'template' as const,
      label: t('channels.template'),
      tone: 'info' as const,
      required: false,
      field: template.target_field,
      from: <code>{template.template}</code>,
      words: templateWords(template, localeLabel)
    }))
  ];
  const shown = all ? fields : fields.slice(0, SHOWN);
  return (
    <ChannelBlock
      title={t('channels.fieldsAndValues')}
      actions={
        canEdit && (
          <>
            <Button
              variant="outline"
              tone="neutral"
              size="sm"
              onClick={() => setOpen({ action: 'edit', kind: 'mapping', field: null })}
            >
              {t('channels.addMapping')}
            </Button>
            <Button
              variant="outline"
              tone="neutral"
              size="sm"
              onClick={() => setOpen({ action: 'edit', kind: 'template', field: null })}
            >
              {t('channels.addTemplate')}
            </Button>
          </>
        )
      }
    >
      <p className={styles.note}>
        {t('channels.fieldsAndValuesText')} {fields.length > 0 && t('channels.fieldMappingsHint')}
      </p>
      {fields.length === 0 ? (
        <p className={styles.note}>{t('channels.fieldMappingsNone')}</p>
      ) : (
        <>
          <div className={styles.scroll}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('channels.fieldInChannel')}</TableHead>
                  <TableHead>{t('channels.madeFrom')}</TableHead>
                  <TableHead>{t('channels.neededHere')}</TableHead>
                  {targets && <TableHead>{t('channels.usedBy')}</TableHead>}
                  {canEdit && (
                    <TableHead>
                      <span className={styles.visuallyHidden}>{t('common.moreActions')}</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map(({ kind, label, tone, required: needed, field, from, words }) => (
                  <TableRow key={field}>
                    <TableCell>
                      <code className={styles.strong}>{field}</code>
                    </TableCell>
                    <TableCell>
                      <span className={styles.from}>
                        <Pill tone={tone}>{label}</Pill>
                        <span>{from}</span>
                        {words.length > 0 && (
                          <span className={styles.note}>{words.join(' · ')}</span>
                        )}
                      </span>
                    </TableCell>
                    <TableCell>{needed ? t('common.required') : '—'}</TableCell>
                    {targets && (
                      <TableCell>
                        <UsedBy
                          channel={channel.code}
                          targets={targets.filter(target => usesField(target, field))}
                        />
                      </TableCell>
                    )}
                    {canEdit && (
                      <TableCell className={styles.rowMenu}>
                        <Menu>
                          <MenuTrigger
                            render={
                              <Button
                                variant="ghost"
                                tone="neutral"
                                size="sm"
                                aria-label={t('channels.fieldActions', { field })}
                              />
                            }
                          >
                            <MoreIcon />
                          </MenuTrigger>
                          <MenuContent align="end">
                            <MenuItem onClick={() => setOpen({ action: 'edit', kind, field })}>
                              {t('channels.editField')}
                            </MenuItem>
                            <MenuItem
                              tone="danger"
                              icon={<TrashIcon />}
                              onClick={() => setOpen({ action: 'remove', kind, field })}
                            >
                              {t('channels.removeFieldAction')}
                            </MenuItem>
                          </MenuContent>
                        </Menu>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {shown.length < fields.length && (
            <div>
              <Button variant="ghost" tone="neutral" size="sm" onClick={() => setAll(true)}>
                {t('channels.showAllFields', { count: fields.length })}
              </Button>
            </div>
          )}
        </>
      )}
      {open?.action === 'edit' && open.kind === 'mapping' && locales && (
        <ChannelMappingDialog
          channel={channel}
          locales={locales}
          field={open.field}
          onClose={close}
        />
      )}
      {open?.action === 'edit' && open.kind === 'template' && locales && (
        <ChannelTemplateDialog
          channel={channel}
          locales={locales}
          field={open.field}
          onClose={close}
        />
      )}
      {open?.action === 'remove' && (
        <RemoveFieldDialog channel={channel} kind={open.kind} field={open.field} onClose={close} />
      )}
    </ChannelBlock>
  );
};

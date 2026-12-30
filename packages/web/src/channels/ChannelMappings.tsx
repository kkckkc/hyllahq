import type { Channel } from '@hyllahq/api-types/channelsContract';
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
import { useState } from 'react';
import { attributesQuery } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelBlock } from './ChannelBlock';
import {
  ChannelMappingDialog,
  ChannelTemplateDialog,
  RemoveFieldDialog
} from './ChannelFieldDialogs';
import styles from './ChannelOverview.module.css';
import { mappingWords, templateWords } from './channelSummary';

/** How many fields are listed until all are asked for. */
const SHOWN = 10;

type Kind = 'mapping' | 'template';
type Open =
  | { action: 'edit'; kind: Kind; field: string | null }
  | { action: 'remove'; kind: Kind; field: string };

/** The fields of a channel that have a name of their own, and where their values come from. */
export const ChannelMappings = ({
  channel,
  locales
}: {
  channel: Channel;
  /** Undefined until they are loaded */
  locales: Locale[] | undefined;
}) => {
  const canEdit = useCan('schema.edit');
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  const localeLabel = (code: string) =>
    locales?.find(locale => locale.code === code)?.label ?? code;
  const fields = [
    ...channel.attribute_mappings.map(mapping => ({
      kind: 'mapping' as const,
      field: mapping.target_field,
      from:
        attributes.data?.find(attribute => attribute.id === mapping.attribute_id)?.label ??
        mapping.attribute_id,
      words: mappingWords(mapping, localeLabel)
    })),
    ...channel.templates.map(template => ({
      kind: 'template' as const,
      field: template.target_field,
      from: <code>{template.template}</code>,
      words: templateWords(template, localeLabel)
    }))
  ];
  const shown = all ? fields : fields.slice(0, SHOWN);
  return (
    <ChannelBlock
      title={t('channels.fieldsAndValues')}
      full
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
        {t('channels.fieldsAndValuesText')}{' '}
        <Link
          to="/$workspace/channels/$channel"
          params={{ workspace, channel: channel.code }}
          search={{ tab: 'targets' }}
          className={styles.textLink}
        >
          {t('channels.openTargets')}
        </Link>
      </p>
      {fields.length === 0 ? (
        <p className={styles.note}>{t('channels.fieldMappingsNone')}</p>
      ) : (
        <>
          <p className={styles.note}>{t('channels.fieldMappingsHint')}</p>
          <div className={styles.scroll}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('channels.fieldInChannel')}</TableHead>
                  <TableHead>{t('channels.madeFrom')}</TableHead>
                  <TableHead>{t('channels.changes')}</TableHead>
                  {canEdit && (
                    <TableHead>
                      <span className={styles.visuallyHidden}>{t('common.moreActions')}</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map(({ kind, field, from, words }) => (
                  <TableRow key={field}>
                    <TableCell>{field}</TableCell>
                    <TableCell>{from}</TableCell>
                    <TableCell>{words.length === 0 ? '—' : words.join(' · ')}</TableCell>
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
                              {t('common.edit')}
                            </MenuItem>
                            <MenuItem
                              tone="danger"
                              icon={<TrashIcon />}
                              onClick={() => setOpen({ action: 'remove', kind, field })}
                            >
                              {t('common.remove')}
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

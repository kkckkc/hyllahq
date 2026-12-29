import { t } from '../i18n/i18n';
import type { Locale } from '@hyllahq/api-types/localesContract';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Button } from '@hyllahq/components/Button';
import { MoreIcon, TrashIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import { Switch } from '@hyllahq/components/Switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { fallbackChainOf } from './localeDraft';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { LocaleDialog } from './LocaleDialog';
import { localesQuery } from './localeQueries';
import styles from './LocalesPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Dialogs = { locale: Locale | null } | null;

export const LocalesPage = () => <LocalesContent />;

export const LocalesContent = ({ setup = false }: { setup?: boolean }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const locales = useQuery(localesQuery(workspace));
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [deleting, setDeleting] = useState<Locale | null>(null);
  const [choosing, setChoosing] = useState<Locale | null>(null);
  const canEdit = useCan('schema.edit');

  const remove = useMutation({
    mutationFn: (code: string) => api.locales.delete({ workspace, locale: code }),
    // The names of the data model lose the language too
    onSuccess: () => queryClient.invalidateQueries()
  });

  const choose = useMutation({
    mutationFn: (code: string) =>
      api.locales.update({ workspace, locale: code, is_model_language: true }),
    onSuccess: () => queryClient.invalidateQueries()
  });

  const toggle = useMutation({
    mutationFn: (change: { code: string; enabled: boolean }) =>
      api.locales.update({
        workspace,
        locale: change.code,
        enabled: change.enabled
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['locales'] })
  });

  const failure = locales.error ?? remove.error ?? toggle.error ?? choose.error;
  const localeList = locales.data ?? [];

  const baseLocales = localeList.filter(locale => locale.enabled && locale.fallback_code === null);
  const addLanguage = canEdit && (
    <Button disabled={!locales.data} onClick={() => setDialog({ locale: null })}>
      {setup && localeList.length === 0
        ? t('workspaces.addBaseLanguage')
        : t('locales.addLanguage')}
    </Button>
  );

  return (
    <div className={styles.page} data-embedded={setup || undefined}>
      {setup ? (
        <div>
          <p>{t('locales.eachLanguageFallsBackAlong')}</p>
          {addLanguage}
        </div>
      ) : (
        <PageHeader
          eyebrow={t('common.settings')}
          title={t('common.languages')}
          subtitle={t('locales.eachLanguageFallsBackAlong')}
        >
          {addLanguage}
        </PageHeader>
      )}
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {locales.data?.length === 0 && (
        <p className={styles.muted}>{t('locales.noLocalesYetAddThe')}</p>
      )}
      {localeList.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.code')}</TableHead>
              <TableHead>{t('common.name')}</TableHead>
              <TableHead>{t('locales.fallsBackTo')}</TableHead>
              <TableHead>{t('locales.on')}</TableHead>
              {canEdit && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {localeList.map(locale => (
              <TableRow
                key={locale.code}
                className={canEdit ? styles.clickable : undefined}
                onClick={canEdit ? () => setDialog({ locale }) : undefined}
              >
                <TableCell>
                  <code className={styles.code}>{locale.code}</code>
                </TableCell>
                <TableCell>
                  {locale.label}
                  {locale.is_model_language && (
                    <span className={styles.reviewed}>{t('locales.modelLanguage')}</span>
                  )}
                  {locale.review_translations && (
                    <span className={styles.reviewed}>{t('locales.reviewed')}</span>
                  )}
                </TableCell>
                <TableCell>
                  <span className={styles.chain}>
                    {fallbackChainOf(localeList, locale.code).map(code => (
                      <code key={code} className={styles.chip}>
                        {code}
                      </code>
                    ))}
                    {locale.fallback_code === null && (
                      <span className={styles.muted}>{t('locales.baseLanguage')}</span>
                    )}
                  </span>
                </TableCell>
                <TableCell onClick={event => event.stopPropagation()}>
                  <Switch
                    size="sm"
                    className={styles.toggle}
                    aria-label={t('locales.enabled', { locale: locale.label })}
                    checked={locale.enabled}
                    disabled={!canEdit || toggle.isPending || locale.is_model_language}
                    title={locale.is_model_language ? t('locales.modelLanguageStaysOn') : undefined}
                    onCheckedChange={enabled => {
                      toggle.reset();
                      toggle.mutate({ code: locale.code, enabled });
                    }}
                  />
                </TableCell>
                {canEdit && (
                  <TableCell onClick={event => event.stopPropagation()}>
                    <span className={styles.actions}>
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              tone="neutral"
                              size="sm"
                              aria-label={t('locales.actionsFor', { locale: locale.label })}
                            />
                          }
                        >
                          <MoreIcon />
                        </MenuTrigger>
                        <MenuContent align="end">
                          <MenuItem onClick={() => setDialog({ locale })}>
                            {t('common.edit')}
                          </MenuItem>
                          {!locale.is_model_language && (
                            <MenuItem
                              disabled={!locale.enabled || choose.isPending}
                              onClick={() => {
                                choose.reset();
                                setChoosing(locale);
                              }}
                            >
                              {t('locales.makeModelLanguage')}
                            </MenuItem>
                          )}
                          <MenuItem
                            tone="danger"
                            icon={<TrashIcon />}
                            onClick={() => {
                              remove.reset();
                              setDeleting(locale);
                            }}
                          >
                            {t('common.delete')}
                          </MenuItem>
                        </MenuContent>
                      </Menu>
                    </span>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {dialog && (
        <LocaleDialog
          key={dialog.locale?.code ?? 'new'}
          locale={dialog.locale}
          locales={localeList}
          defaultFallback={setup && baseLocales.length === 1 ? baseLocales[0]?.code : undefined}
          onClose={() => setDialog(null)}
        />
      )}
      <AlertDialog open={choosing !== null} onOpenChange={open => !open && setChoosing(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>
            {t('locales.makeModelLanguageTitle', { locale: choosing?.label })}
          </AlertDialogTitle>
          <AlertDialogDescription>{t('locales.makeModelLanguageHint')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <AlertDialogClose
              render={<DialogConfirm />}
              onClick={() => choosing && choose.mutate(choosing.code)}
            >
              {t('locales.makeModelLanguage')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={deleting !== null} onOpenChange={open => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('common.delete2', { deleting: deleting?.label })}</AlertDialogTitle>
          <AlertDialogDescription>{t('locales.aLocaleThatAChannel')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <AlertDialogClose
              render={<DialogConfirm destructive />}
              onClick={() => deleting && remove.mutate(deleting.code)}
            >
              {t('common.delete')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

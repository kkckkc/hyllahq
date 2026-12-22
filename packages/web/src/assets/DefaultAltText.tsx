import type { Asset } from '@hyllahq/api-types/assetsContract';
import { MAX_ALT_LENGTH } from '@hyllahq/api-types/assetsContract';
import { localesAnywhere } from '@hyllahq/api-types/permissions';
import { Input } from '@hyllahq/components/Input';
import { useToast } from '@hyllahq/components/Toast';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { useAccess, useMustPropose } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { useSetDefaultAlt } from './assetQueries';
import styles from './AssetLibraryPage.module.css';

/**
 * The default alt text of an image in each locale the user can read, saved when a field loses
 * focus. Records that link the image use it where they have no alt text of their own.
 */
export const DefaultAltText = ({ asset, canEdit }: { asset: Asset; canEdit: boolean }) => {
  const workspace = useWorkspaceId();
  const access = useAccess();
  const locales = useQuery(localesQuery(workspace));
  const setDefault = useSetDefaultAlt(workspace);
  const toasts = useToast();
  const mustPropose = useMustPropose().all;
  if (access === undefined) return null;
  const readable = localesAnywhere(access, 'data.view');
  const editable = localesAnywhere(access, 'data.edit');
  const codes = (locales.data ?? [])
    .filter(({ code, enabled }) => enabled && (readable === 'all' || readable.includes(code)))
    .map(locale => locale.code);

  return (
    <div className={styles.rights}>
      <span className={styles.muted}>{t('assets.defaultAltTextHint')}</span>
      {codes.map(locale => {
        const current = asset.default_alt[locale] ?? '';
        return (
          <div key={locale} className={styles.rightsRow}>
            <span className={styles.label}>{locale}</span>
            <Input
              // A new key when the asset or saved text changes, so that the field shows what is saved
              key={`${asset.id}|${current}`}
              size="sm"
              defaultValue={current}
              readOnly={
                !canEdit || mustPropose || (editable !== 'all' && !editable.includes(locale))
              }
              maxLength={MAX_ALT_LENGTH}
              aria-label={t('assets.defaultAltTextIn', { locale })}
              onBlur={event => {
                const text = event.currentTarget.value.trim();
                if (text === current) return;
                setDefault.mutate(
                  { id: asset.id, locale, text: text === '' ? null : text },
                  {
                    onError: error =>
                      toasts.add({
                        title: t('assets.couldNotSaveAltText'),
                        description: errorMessage(error),
                        type: 'danger'
                      })
                  }
                );
              }}
            />
          </div>
        );
      })}
    </div>
  );
};

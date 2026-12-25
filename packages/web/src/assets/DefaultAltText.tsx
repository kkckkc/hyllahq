import type { Asset } from '@hyllahq/api-types/assetsContract';
import { MAX_ALT_LENGTH } from '@hyllahq/api-types/assetsContract';
import { Input } from '@hyllahq/components/Input';
import { useToast } from '@hyllahq/components/Toast';
import { errorMessage } from '../attributes/attributeQueries';
import { useMustPropose } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { useAltLocales } from './altLocales';
import { useSetDefaultAlt } from './assetQueries';
import styles from './AssetLibraryPage.module.css';

/**
 * The default alt text of an image in the locale chosen at the top, saved when the field loses
 * focus, with a badge for each locale to show which have one. Records that link the image use it
 * where they have no alt text of their own.
 */
export const DefaultAltText = ({ asset, canEdit }: { asset: Asset; canEdit: boolean }) => {
  const workspace = useWorkspaceId();
  const alt = useAltLocales();
  const setDefault = useSetDefaultAlt(workspace);
  const toasts = useToast();
  const mustPropose = useMustPropose().all;
  if (alt === null || alt.current === null) return null;
  const locale = alt.current;
  const current = asset.default_alt[locale] ?? '';

  return (
    <div className={styles.altTexts}>
      <Input
        // A new key when the asset, locale or saved text changes, so that the field shows what is saved
        key={`${asset.id}|${locale}|${current}`}
        size="sm"
        defaultValue={current}
        readOnly={!canEdit || mustPropose || !alt.canEdit(locale)}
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
      <div className={styles.altBadges} data-testid="alt-locale-badges">
        {alt.codes.map(code => {
          const has = (asset.default_alt[code] ?? '') !== '';
          return (
            <span
              key={code}
              className={styles.altBadge}
              data-has={has}
              data-current={code === locale}
              title={
                has
                  ? t('assets.hasLocale', { locale: code })
                  : t('assets.missingInLocale', { locale: code })
              }
            >
              {code} {has ? '✓' : '–'}
            </span>
          );
        })}
      </div>
    </div>
  );
};

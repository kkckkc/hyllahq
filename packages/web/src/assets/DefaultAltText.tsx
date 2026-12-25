import type { Asset } from '@hyllahq/api-types/assetsContract';
import { MAX_ALT_LENGTH } from '@hyllahq/api-types/assetsContract';
import { Input } from '@hyllahq/components/Input';
import { useToast } from '@hyllahq/components/Toast';
import { useQuery } from '@tanstack/react-query';
import {
  aiStatusQuery,
  assetAltProposalsQuery,
  useReviewDefaultAlt,
  useSuggestDefaultAlt
} from '../ai/aiQueries';
import { errorMessage } from '../attributes/attributeQueries';
import { useMustPropose } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { AltProposal, SuggestAltButton } from './AltSuggestion';
import { useAltLocales } from './altLocales';
import { useSetDefaultAlt } from './assetQueries';
import styles from './AssetLibraryPage.module.css';

/**
 * The default alt text of an image in the locale chosen at the top, saved when the field loses
 * focus, with a badge for each locale to show which have one. Records that link the image use it
 * where they have no alt text of their own. AI can suggest the text, which is saved once accepted.
 */
export const DefaultAltText = ({ asset, canEdit }: { asset: Asset; canEdit: boolean }) => {
  const workspace = useWorkspaceId();
  const alt = useAltLocales();
  const setDefault = useSetDefaultAlt(workspace);
  const toasts = useToast();
  const mustPropose = useMustPropose().all;
  const suggest = useSuggestDefaultAlt();
  const review = useReviewDefaultAlt();
  const locale = alt?.current ?? null;
  const editable = canEdit && !mustPropose && locale !== null && alt?.canEdit(locale) === true;
  const status = useQuery({ ...aiStatusQuery(workspace), enabled: editable });
  const proposals = useQuery({
    ...assetAltProposalsQuery(workspace, asset.id),
    enabled: editable
  });
  if (alt === null || locale === null) return null;
  const current = asset.default_alt[locale] ?? '';
  const canSuggest =
    editable && (status.data?.providers ?? []).some(provider => provider.describes);
  const proposal = editable
    ? proposals.data?.items.find(candidate => candidate.locale === locale)
    : undefined;
  const failed = (title: string) => (error: unknown) =>
    toasts.add({ title, description: errorMessage(error), type: 'danger' });

  return (
    <div className={styles.altTexts}>
      <div className={styles.altInputRow}>
        <Input
          className={styles.altInput}
          // A new key when the asset, locale or saved text changes, so that the field shows what is saved
          key={`${asset.id}|${locale}|${current}`}
          size="sm"
          defaultValue={current}
          readOnly={!editable}
          maxLength={MAX_ALT_LENGTH}
          aria-label={t('assets.defaultAltTextIn', { locale })}
          onBlur={event => {
            const text = event.currentTarget.value.trim();
            if (text === current) return;
            setDefault.mutate(
              { id: asset.id, locale, text: text === '' ? null : text },
              { onError: failed(t('assets.couldNotSaveAltText')) }
            );
          }}
        />
        {canSuggest && (
          <SuggestAltButton
            name={asset.name}
            locale={locale}
            size="sm"
            pending={suggest.isPending}
            onSuggest={() =>
              suggest.mutate(
                { id: asset.id, locale },
                { onError: failed(t('assets.couldNotSuggestAltText')) }
              )
            }
          />
        )}
      </div>
      {proposal && proposal.text !== current && (
        <AltProposal
          name={asset.name}
          locale={locale}
          proposal={proposal}
          pending={review.isPending || setDefault.isPending}
          onDecide={decision =>
            review.mutate(
              { id: asset.id, locale, proposal: proposal.id, decision },
              { onError: failed(t('ai.couldNotReview')) }
            )
          }
        />
      )}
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

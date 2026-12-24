import { resolveAlt } from '@hyllahq/api-types/altText';
import { authorize } from '@hyllahq/api-types/permissions';
import { useAccess, useMustPropose } from '../auth/workspaceAccess';
import { entityCatalogsQuery } from '../catalog/entityClassificationQueries';
import { t } from '../i18n/i18n';
import type { EntityAsset } from '@hyllahq/api-types/assetLinksContract';
import type { LocaleFilePurpose } from '@hyllahq/api-types/assetsContract';
import { Button } from '@hyllahq/components/Button';
import { SparkleIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import { useToast } from '@hyllahq/components/Toast';
import { Tooltip } from '@hyllahq/components/Tooltip';
import { useQuery } from '@tanstack/react-query';
import type { AiAltProposal } from '@hyllahq/api-types/aiContract';
import { useRef } from 'react';
import {
  aiStatusQuery,
  entityAltProposalsQuery,
  useReviewAlt,
  useSuggestAlt
} from '../ai/aiQueries';
import { errorMessage } from '../attributes/attributeQueries';
import { useStructuralEdits } from '../changes/structuralEdits';
import { localesQuery } from '../locales/localeQueries';
import { fallbackChainOf } from '../locales/localeDraft';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { localeFileUrl } from './assetFiles';
import { formatSize } from './assetFormat';
import { LOCALISED_NOUN, missingLocalesOf } from './entityAssetGroups';
import { useSetAlt, useSetLocaleFile } from './entityAssetQueries';
import styles from './LocalisedMetadata.module.css';

const FILE_ACCEPT: Record<LocaleFilePurpose, string> = {
  caption: '.vtt,text/vtt',
  version: '.pdf,application/pdf'
};

/** The caption of a video or the language version of a document in one locale. */
const LocaleFileRow = ({
  item,
  locale,
  canEdit
}: {
  item: EntityAsset;
  locale: string;
  canEdit: boolean;
}) => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const mutation = useSetLocaleFile(workspace);
  const input = useRef<HTMLInputElement>(null);
  const purpose: LocaleFilePurpose = item.asset.kind === 'video' ? 'caption' : 'version';
  const file = item.asset.locale_files.find(
    candidate => candidate.purpose === purpose && candidate.locale === locale
  );
  const change = (next: File | null) =>
    mutation.mutate(
      { assetId: item.asset.id, purpose, locale, file: next },
      {
        onError: error =>
          toasts.add({
            title: t('assets.couldNotSave'),
            description: errorMessage(error)
          })
      }
    );

  return (
    <li className={styles.row}>
      <div className={styles.fileRow}>
        <span className={styles.fileState}>
          {file ? (
            <>
              <Tooltip content={<span className={styles.fullName}>{file.name}</span>}>
                <a
                  className={styles.fileName}
                  href={localeFileUrl(workspace, item.asset.id, purpose, locale)}
                  download
                >
                  {file.name}
                </a>
              </Tooltip>
              <span className={styles.fileSize}>{formatSize(file.size)}</span>
            </>
          ) : (
            <span className={styles.missing}>
              {purpose === 'version' ? t('assets.noLanguageOverride') : t('common.missing')}
            </span>
          )}
        </span>
        {canEdit && (
          <>
            <input
              ref={input}
              className={styles.hidden}
              type="file"
              accept={FILE_ACCEPT[purpose]}
              aria-label={t(
                purpose === 'caption' ? 'assets.captionFileFor' : 'assets.versionFileFor',
                {
                  locale
                }
              )}
              onChange={event => {
                const chosen = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (chosen) change(chosen);
              }}
            />
            <Button
              size="sm"
              variant="outline"
              tone="neutral"
              disabled={mutation.isPending}
              onClick={() => input.current?.click()}
            >
              {file ? t('assets.replace') : t('common.upload')}
            </Button>
            {file && (
              <Button
                size="sm"
                variant="ghost"
                tone="danger"
                disabled={mutation.isPending}
                onClick={() => change(null)}
              >
                {t('common.remove')}
              </Button>
            )}
          </>
        )}
      </div>
    </li>
  );
};

/** The alt text of an image link in one locale, saved when the field loses focus. */
const AltRow = ({
  item,
  locale,
  chain,
  canEdit,
  canSuggest,
  proposal,
  entityId
}: {
  item: EntityAsset;
  locale: string;
  chain: readonly string[];
  canEdit: boolean;
  /** Whether AI can be asked for the alt text, which it is where it can be edited */
  canSuggest: boolean;
  /** Whether the default of the image can be set from here, for every record that links it */
  /** The open AI proposal for the link in this locale */
  proposal: AiAltProposal | undefined;
  entityId: string;
}) => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const setAlt = useSetAlt(workspace, entityId);
  const suggest = useSuggestAlt(entityId);
  const review = useReviewAlt(entityId);
  const own = item.alt[locale] ?? '';
  const shown = resolveAlt(item.alt, item.asset.default_alt, locale, chain);
  const saveText = (text: string | null) =>
    setAlt.mutate(
      { link: item.id, locale, text },
      {
        onError: error =>
          toasts.add({
            title: t('assets.couldNotSaveAltText'),
            description: errorMessage(error)
          })
      }
    );
  // Accepting is an edit of the field, saved with the record like a typed one; only rejecting
  // is sent on its own, as it changes nothing on the record
  const decide = (decision: 'accept' | 'reject') => {
    if (proposal === undefined) return;
    if (decision === 'accept') {
      saveText(proposal.text);
      return;
    }
    review.mutate(
      { link: item.id, locale, proposal: proposal.id, decision },
      {
        onError: error =>
          toasts.add({
            title: t('ai.couldNotReview'),
            description: errorMessage(error),
            type: 'danger'
          })
      }
    );
  };

  return (
    <li className={styles.row}>
      <div className={styles.inputRow}>
        <Input
          className={styles.altInput}
          // A new key when the saved text changes, so that the field shows what the server has
          key={own}
          size="md"
          defaultValue={own}
          readOnly={!canEdit}
          maxLength={1000}
          aria-label={t('assets.altTextInFor', { locale, name: item.asset.name })}
          placeholder={own === '' ? (shown?.text ?? '') : ''}
          onBlur={event => {
            const text = event.currentTarget.value.trim();
            if (text === own) return;
            saveText(text === '' ? null : text);
          }}
        />
        {canSuggest && (
          <Button
            size="md"
            tone="neutral"
            disabled={suggest.isPending}
            aria-label={t('assets.suggestAltTextFor', { locale, name: item.asset.name })}
            title={t('ai.suggest')}
            onClick={() =>
              suggest.mutate(
                { link: item.id, locale },
                {
                  onError: error =>
                    toasts.add({
                      title: t('assets.couldNotSuggestAltText'),
                      description: errorMessage(error),
                      type: 'danger'
                    })
                }
              )
            }
          >
            <SparkleIcon />
          </Button>
        )}
      </div>
      {proposal && proposal.text !== own && (
        <div className={styles.proposal} data-testid="alt-proposal">
          <span className={styles.proposalText}>{proposal.text}</span>
          {proposal.can_review && (
            <div className={styles.proposalActions}>
              {(['accept', 'reject'] as const).map(decision => (
                <Button
                  key={decision}
                  size="sm"
                  variant="ghost"
                  tone={decision === 'reject' ? 'neutral' : undefined}
                  disabled={review.isPending || setAlt.isPending}
                  aria-label={t(
                    decision === 'accept' ? 'assets.acceptAltTextFor' : 'assets.rejectAltTextFor',
                    { locale, name: item.asset.name }
                  )}
                  onClick={() => decide(decision)}
                >
                  {t(decision === 'accept' ? 'ai.accept' : 'ai.reject')}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
      {own === '' && shown !== null && (
        <span className={styles.hint}>
          {shown.source === 'link'
            ? t('assets.showsTheTextOf', { from: shown.locale })
            : shown.locale === locale
              ? t('assets.showsTheDefault')
              : t('assets.showsTheDefaultOf', { from: shown.locale })}
        </span>
      )}
    </li>
  );
};

/**
 * The alt text of an image link, the captions of a video or the language versions of a document,
 * per locale, with the locales that lack one. Alt text belongs to a link, so it is edited on the
 * level that links the image; a level that inherits the link only reads it.
 */
export const LocalisedMetadata = ({
  item,
  canEdit,
  entityId,
  readableLocales,
  locale
}: {
  item: EntityAsset;
  canEdit: boolean;
  entityId: string;
  readableLocales: 'all' | readonly string[];
  /** The locale chosen at the top of the record, whose text is shown for editing. */
  locale: string | null;
}) => {
  const workspace = useWorkspaceId();
  const locales = useQuery(localesQuery(workspace));
  const access = useAccess();
  const catalogs = useQuery(entityCatalogsQuery(workspace, entityId));
  const catalogCodes = (catalogs.data ?? []).map(catalog => catalog.code);
  // Suggestions and the default of an image are saved on their own, so they are not offered while
  // there are staged edits, or to those who may only propose changes
  const mustPropose = useMustPropose().all;
  const staging = (useStructuralEdits()?.changes.length ?? 0) > 0 || mustPropose;
  const status = useQuery({
    ...aiStatusQuery(workspace),
    enabled: item.asset.kind === 'image' && !item.inherited && !staging
  });
  const proposals = useQuery({
    ...entityAltProposalsQuery(workspace, entityId),
    enabled: item.asset.kind === 'image' && !item.inherited && !staging
  });
  const aiWrites = (status.data?.providers ?? []).some(provider => provider.describes);
  const enabled = (locales.data ?? []).filter(locale => locale.enabled);
  const codes = enabled
    .map(locale => locale.code)
    .filter(
      code =>
        item.asset.kind !== 'image' || readableLocales === 'all' || readableLocales.includes(code)
    );
  if (codes.length === 0) return null;
  const missing = missingLocalesOf(item, codes);
  const noun = LOCALISED_NOUN[item.asset.kind];
  // Alt text is the link's own, so only the level that holds the link can change it
  const editable = (locale: string) =>
    !item.inherited &&
    access !== undefined &&
    authorize(access, 'data.edit', {
      catalogs: catalogCodes,
      locale,
      valueCatalog: '',
      attributeGroups: []
    });

  const current = locale !== null && codes.includes(locale) ? locale : codes[0]!;
  const title = noun[0]!.toUpperCase() + noun.slice(1);

  return (
    <section className={styles.root} aria-label={title}>
      <h3 className={styles.title}>{title}</h3>
      <ul className={styles.rows}>
        {item.asset.kind === 'image' ? (
          <AltRow
            item={item}
            locale={current}
            chain={fallbackChainOf(enabled, current).filter(fallback => codes.includes(fallback))}
            canEdit={editable(current)}
            canSuggest={aiWrites && !staging && editable(current)}
            proposal={(proposals.data?.items ?? []).find(
              candidate => candidate.link === item.id && candidate.locale === current
            )}
            entityId={entityId}
          />
        ) : (
          <LocaleFileRow
            item={item}
            locale={current}
            // A caption or version belongs to the asset, whichever level links it
            canEdit={canEdit}
          />
        )}
      </ul>
      <div className={styles.badges} data-testid="locale-badges">
        {codes.map(code => (
          <span
            key={code}
            className={styles.badge}
            data-has={!missing.includes(code)}
            data-current={code === current}
            title={
              missing.includes(code)
                ? t('assets.missingInLocale', { locale: code })
                : t('assets.hasLocale', { locale: code })
            }
          >
            {code} {missing.includes(code) ? '–' : '✓'}
          </span>
        ))}
      </div>
    </section>
  );
};

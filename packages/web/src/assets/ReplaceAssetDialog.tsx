import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { Button } from '@hyllahq/components/Button';
import { t } from '../i18n/i18n';
import type { OnlyHereRefusal, ReplaceScope } from './replaceScope';

const refusalText = (refusal: OnlyHereRefusal) => {
  switch (refusal) {
    case 'unsaved':
      return t('assets.replaceOnlyHereUnsaved');
    case 'propose':
      return t('assets.replaceOnlyHerePropose');
    case 'not-used':
      return t('assets.replaceOnlyHereNotUsed');
  }
};

/** Asks whether the file of an asset that others use too is replaced for them as well. */
export const ReplaceAssetDialog = ({
  name,
  file,
  scope,
  from,
  error,
  pending,
  onOnlyHere,
  onEverywhere,
  onClose
}: {
  name: string;
  /** The name of the new file */
  file: string;
  scope: ReplaceScope;
  /** The level an inherited asset is linked on; null for the record's own */
  from: string | null;
  /** The message of a failed attempt */
  error?: string | undefined;
  pending: boolean;
  onOnlyHere: () => void;
  onEverywhere: () => void;
  onClose: () => void;
}) => (
  <AlertDialog open onOpenChange={next => !next && !pending && onClose()}>
    <AlertDialogContent>
      <AlertDialogTitle>{t('assets.replaceAsset', { name })}</AlertDialogTitle>
      <AlertDialogDescription>
        {[
          ...(from === null ? [] : [t('assets.replaceInherited', { levelName: from })]),
          ...(scope.records > 1 ? [t('assets.replaceUsedOn', { count: scope.records })] : []),
          ...(scope.refusal === null
            ? [t('assets.replaceWith', { file })]
            : [t('assets.replaceEverywhereWith', { file }), refusalText(scope.refusal)])
        ].join(' ')}
      </AlertDialogDescription>
      {error && <p role="alert">{error}</p>}
      <AlertDialogActions>
        <AlertDialogClose disabled={pending} render={<Button variant="ghost" tone="neutral" />}>
          {t('common.cancel')}
        </AlertDialogClose>
        <Button
          variant="outline"
          tone="neutral"
          disabled={pending || scope.refusal !== null}
          onClick={onOnlyHere}
        >
          {t('assets.replaceOnlyHere')}
        </Button>
        <Button disabled={pending} onClick={onEverywhere}>
          {t('assets.replaceEverywhere')}
        </Button>
      </AlertDialogActions>
    </AlertDialogContent>
  </AlertDialog>
);

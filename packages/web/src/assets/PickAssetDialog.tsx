import type { Asset } from '@hyllahq/api-types/assetsContract';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel } from '@hyllahq/components/DialogButtons';
import { t } from '../i18n/i18n';
import { LibraryPicker } from './LibraryPicker';

/**
 * Picks one asset from the library. It has no form: its submit would also reach the form that the
 * dialog is opened from.
 */
export const PickAssetDialog = ({
  current,
  onPick,
  onClose
}: {
  /** The id of the asset chosen now; empty for none */
  current: string;
  onPick: (asset: Asset) => void;
  onClose: () => void;
}) => (
  <Dialog open onOpenChange={open => !open && onClose()}>
    <DialogContent size="lg">
      <DialogHeader>
        <DialogTitle>{t('assets.chooseAsset')}</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <LibraryPicker
          picked={new Set([current])}
          onToggle={asset => {
            onPick(asset);
            onClose();
          }}
        />
      </DialogBody>
      <DialogActions>
        <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
      </DialogActions>
    </DialogContent>
  </Dialog>
);

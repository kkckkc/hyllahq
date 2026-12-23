import type { Asset } from '@hyllahq/api-types/assetsContract';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { useToast } from '@hyllahq/components/Toast';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { duplicateWarning } from './assetFormat';
import { type DamChoice, DamPicker, damChoiceKey, reusedNotice } from './DamPicker';
import { useLinkDamAsset } from './damQueries';

/** Links assets of a DAM into the library. One that fails stays chosen, the rest go through. */
export const DamPickerDialog = ({
  onLinked,
  onClose
}: {
  onLinked: (asset: Asset) => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const link = useLinkDamAsset(workspace);
  const toasts = useToast();
  const [chosen, setChosen] = useState<DamChoice[]>([]);
  const [busy, setBusy] = useState(false);

  const toggle = (choice: DamChoice) =>
    setChosen(all => {
      const key = damChoiceKey(choice);
      return all.some(one => damChoiceKey(one) === key)
        ? all.filter(one => damChoiceKey(one) !== key)
        : [...all, choice];
    });

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    let failures = 0;
    for (const choice of chosen) {
      try {
        const asset = await link.mutateAsync({
          connector: choice.connector,
          externalId: choice.external_id
        });
        setChosen(all => all.filter(one => damChoiceKey(one) !== damChoiceKey(choice)));
        onLinked(asset);
        const warning = reusedNotice(choice, asset) ?? duplicateWarning(asset);
        if (warning) toasts.add(warning);
      } catch (error) {
        failures += 1;
        toasts.add({
          title: t('assets.couldNotLink', { file: choice.name }),
          description: errorMessage(error)
        });
      }
    }
    setBusy(false);
    if (failures === 0) onClose();
  };

  return (
    <Dialog open onOpenChange={open => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('assets.linkFromDam')}</DialogTitle>
          <DialogDescription>{t('assets.theFilesStayInTheDam')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <DamPicker picked={new Set(chosen.map(damChoiceKey))} onToggle={toggle} />
          </DialogBody>
          <DialogActions>
            <DialogCancel disabled={busy} onClick={onClose}>
              {t('common.cancel')}
            </DialogCancel>
            <DialogConfirm type="submit" disabled={busy || chosen.length === 0}>
              {busy ? t('common.adding') : t('assets.addAssets', { count: chosen.length })}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

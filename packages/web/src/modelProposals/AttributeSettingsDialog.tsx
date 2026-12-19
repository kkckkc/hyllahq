import { t } from '../i18n/i18n';
import type { AttributeType } from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { useState } from 'react';
import { configFrom, type Draft, emptyDraft } from '../attributes/attributeDraft';
import { TypeSettings } from '../attributes/AttributeTypeSettings';
import { widgetOf } from '../attributeTypes/registry';
import type { DraftAttribute } from './proposalDraft';

/** Nothing is saved yet, so options can still be given other codes and be removed. */
const draftOf = ({ type, code, label, config }: DraftAttribute): Draft => {
  const draft: Draft = {
    ...emptyDraft(),
    type: type as AttributeType,
    code,
    label,
    severity: config['severity'] === 'warning' ? 'warning' : 'error',
    ...widgetOf(type).settings.fromConfig(config)
  };
  return { ...draft, options: draft.options.map(option => ({ ...option, saved: false })) };
};

/** The settings of the type of a proposed attribute. */
export const AttributeSettingsDialog = ({
  attribute,
  entityTypes,
  onSave,
  onClose
}: {
  attribute: DraftAttribute;
  /** What a reference can point to: proposed types as well as those of the workspace */
  entityTypes: readonly { code: string; label: string }[];
  onSave: (config: Record<string, unknown>) => void;
  onClose: () => void;
}) => {
  const [draft, setDraft] = useState(() => draftOf(attribute));
  const change = (next: Partial<Draft>) => setDraft(current => ({ ...current, ...next }));

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('modelProposals.settingsOf', { attribute: attribute.label })}
          </DialogTitle>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            onSave(configFrom(draft));
            onClose();
          }}
        >
          <DialogBody>
            {attribute.type === 'entity_reference' ? (
              <>
                <fieldset>
                  <legend>{t('attributeTypes.allowedEntityTypes')}</legend>
                  {entityTypes.map(type => (
                    <div key={type.code}>
                      <Checkbox
                        checked={draft.entityTypes.includes(type.code)}
                        onCheckedChange={checked =>
                          change({
                            entityTypes: checked
                              ? [...draft.entityTypes, type.code]
                              : draft.entityTypes.filter(code => code !== type.code)
                          })
                        }
                      >
                        {type.label}
                      </Checkbox>
                    </div>
                  ))}
                </fieldset>
                <Checkbox
                  checked={draft.multiple}
                  onCheckedChange={multiple => change({ multiple })}
                >
                  {t('attributeTypes.allowSeveralEntities')}
                </Checkbox>
              </>
            ) : (
              <TypeSettings draft={draft} editing={false} change={change} />
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('common.save')}</Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

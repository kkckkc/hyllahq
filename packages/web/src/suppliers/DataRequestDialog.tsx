import { t } from '../i18n/i18n';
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
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { localesQuery } from '../locales/localeQueries';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Suppliers.module.css';

const toggled = (set: ReadonlySet<string>, id: string, on: boolean) => {
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
};

/** Asks a supplier for values of all its records, with a due date and instructions. */
export const DataRequestDialog = ({
  supplierId,
  onClose
}: {
  supplierId: string;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const attributes = useQuery(attributesQuery(workspace)).data?.filter(
    attribute => !attribute.archived
  );
  const locales = useQuery(localesQuery(workspace)).data?.filter(locale => locale.enabled);
  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [chosenLocales, setChosenLocales] = useState<ReadonlySet<string>>(new Set());
  const needsLocales = attributes?.some(
    attribute => chosen.has(attribute.id) && attribute.localizable
  );

  const create = useMutation({
    mutationFn: () =>
      api.suppliers.requests.create({
        workspace,
        supplier_id: supplierId,
        name,
        instructions,
        due_date: dueDate === '' ? null : dueDate,
        attribute_ids: [...chosen],
        locales: needsLocales ? [...chosenLocales] : [],
        entity_ids: null
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['suppliers', workspace] });
      onClose();
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    create.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('suppliers.newRequest')}</DialogTitle>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('suppliers.requestName')}</FieldLabel>
              <Input
                autoFocus
                required
                maxLength={200}
                value={name}
                onChange={event => setName(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel>{t('suppliers.dueDate')}</FieldLabel>
              <Input
                type="date"
                value={dueDate}
                onChange={event => setDueDate(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel>{t('suppliers.instructions')}</FieldLabel>
              <textarea
                className={styles.textarea}
                maxLength={5000}
                value={instructions}
                onChange={event => setInstructions(event.target.value)}
              />
            </Field>
            <Fieldset>
              <FieldsetLegend>{t('suppliers.valuesAskedFor')}</FieldsetLegend>
              <div className={styles.checks}>
                {attributes?.map(attribute => (
                  <Checkbox
                    key={attribute.id}
                    checked={chosen.has(attribute.id)}
                    onCheckedChange={on => setChosen(toggled(chosen, attribute.id, on))}
                  >
                    {attribute.label}
                  </Checkbox>
                ))}
              </div>
            </Fieldset>
            {needsLocales && (
              <Fieldset>
                <FieldsetLegend>{t('suppliers.localesAskedFor')}</FieldsetLegend>
                <p className={styles.muted}>{t('suppliers.localesHelp')}</p>
                <div className={styles.checks}>
                  {locales?.map(locale => (
                    <Checkbox
                      key={locale.code}
                      checked={chosenLocales.has(locale.code)}
                      onCheckedChange={on =>
                        setChosenLocales(toggled(chosenLocales, locale.code, on))
                      }
                    >
                      {locale.label}
                    </Checkbox>
                  ))}
                </div>
              </Fieldset>
            )}
            {create.error && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(create.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={
                create.isPending ||
                chosen.size === 0 ||
                (needsLocales === true && chosenLocales.size === 0)
              }
            >
              {t('common.create')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

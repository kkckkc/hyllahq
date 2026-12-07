import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { Button } from '@hyllahq/components/Button';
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
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage, WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { parseSyndicationLevel } from './channelDraft';
import styles from './ChannelsPage.module.css';

/** Creates a channel, or changes the name, locales and syndicated level of an existing one. */
export const ChannelDialog = ({
  channel,
  locales,
  onClose
}: {
  /** Null to create a new channel */
  channel: Channel | null;
  locales: Locale[];
  onClose: () => void;
}) => {
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(channel?.label ?? '');
  const [selected, setSelected] = useState<string[]>(channel?.locale_codes ?? []);
  const [levelText, setLevelText] = useState(String(channel?.syndication_level ?? ''));
  const [error, setError] = useState<unknown>(null);
  const { code, setCode, locked } = useCodeDraft(label, channel?.code);
  const { level, problem } = parseSyndicationLevel(levelText);

  const save = useMutation({
    mutationFn: async () => {
      if (channel) {
        await api.channels.update({
          workspace: WORKSPACE,
          channel: channel.code,
          label,
          locale_codes: selected,
          syndication_level: level
        });
        return;
      }
      await api.channels.create({
        workspace: WORKSPACE,
        code,
        label,
        locale_codes: selected,
        syndication_level: level
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['channels'] });
      onClose();
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{channel ? channel.label : 'New channel'}</DialogTitle>
          <DialogDescription>
            A channel is a place the catalogue is published to, such as a web shop or a print
            catalogue, with its own locales and its own view of the variants.
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>Name</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            <CodeField code={code} locked={locked} onChange={setCode} />
            <Fieldset>
              <FieldsetLegend>Locales</FieldsetLegend>
              <div className={styles.checks}>
                {locales.length === 0 && <span className={styles.muted}>Add locales first</span>}
                {locales.map(locale => (
                  <label key={locale.code} className={styles.inline}>
                    <input
                      type="checkbox"
                      checked={selected.includes(locale.code)}
                      onChange={event =>
                        setSelected(
                          event.target.checked
                            ? [...selected, locale.code]
                            : selected.filter(code => code !== locale.code)
                        )
                      }
                    />
                    {locale.label}
                  </label>
                ))}
              </div>
            </Fieldset>
            <Field>
              <FieldLabel>Variant level published (blank for the root, 0 and up)</FieldLabel>
              <Input value={levelText} onChange={event => setLevelText(event.target.value)} />
            </Field>
            {(problem ?? error) !== null && (
              <p className={dialogStyles.error} role="alert">
                {problem ?? errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                save.isPending ||
                label.trim() === '' ||
                (!channel && code === '') ||
                problem !== null
              }
            >
              {channel ? 'Save' : 'Create'}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

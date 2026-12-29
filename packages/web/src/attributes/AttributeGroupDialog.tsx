import { t } from '../i18n/i18n';
import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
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
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import type { Labels } from '@hyllahq/api-types/modelLabels';
import { Switch } from '@hyllahq/components/Switch';
import { DEFAULT_SOURCES } from '@hyllahq/api-types/attributeOwnership';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { mainName, nameInput, namesChanged, namesOf } from '../locales/labelsDraft';
import { useModelLanguage } from '../locales/localeQueries';
import { LocalizedTextField } from '../locales/LocalizedTextField';
import styles from './AttributeDialog.module.css';
import { errorMessage } from './attributeQueries';
import { canPromote, scopeLabel } from './scopeLabel';
import { AttributeSources } from './AttributeSources';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/**
 * Creates an attribute group, or changes an existing one: its name and the source precedence its
 * attributes inherit when they have none of their own.
 */
export const AttributeGroupDialog = ({
  group,
  onCreated,
  onClose
}: {
  /** Null to create a new group */
  group: AttributeGroup | null;
  onCreated?: (group: AttributeGroup) => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const savedNames = namesOf(group);
  const [names, setNames] = useState<Labels>(savedNames);
  const modelLanguage = useModelLanguage();
  const label = mainName(names, modelLanguage ?? null);
  const [sources, setSources] = useState<string[] | null>(group?.sources ?? null);
  const [error, setError] = useState<unknown>(null);
  const { code, setCode, locked } = useCodeDraft(label, group?.code);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['attributeGroups'] }),
      queryClient.invalidateQueries({ queryKey: ['attributes'] })
    ]);

  const save = useMutation({
    mutationFn: async () => {
      const named = nameInput(names, modelLanguage ?? null);
      if (group) {
        await api.attributeGroups.update({
          workspace,
          id: group.id,
          ...named,
          sources
        });
        return null;
      }
      return api.attributeGroups.create({ workspace, code, ...named, sources });
    },
    onSuccess: async created => {
      // Many pages show the names of groups
      if (namesChanged(savedNames, names)) await queryClient.invalidateQueries();
      else await refresh();
      if (created) onCreated?.(created);
      onClose();
    },
    onError: setError
  });

  const promote = useMutation({
    mutationFn: () => {
      if (!group) throw new Error(t('attributes.noGroupToPromote'));
      return api.attributeGroups.promote({
        workspace,
        id: group.id,
        to: { kind: 'global' }
      });
    },
    onSuccess: async () => {
      await refresh();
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
          <DialogTitle>{group ? group.label : t('attributes.newAttributeGroup')}</DialogTitle>
          <DialogDescription>{t('attributes.groupsOrganiseAttributesDeletingA')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <LocalizedTextField
              label={t('common.name')}
              value={names}
              saved={savedNames}
              onChange={setNames}
            />
            <CodeField code={code} locked={locked} onChange={setCode} />
            <Switch
              size="sm"
              checked={sources !== null}
              onCheckedChange={on => setSources(on ? [...DEFAULT_SOURCES] : null)}
            >
              {t('attributes.sourcePrecedenceForItsAttributes')}
            </Switch>
            {sources !== null && (
              <>
                <p className={styles.hint}>{t('attributes.attributesInTheGroupWithout')}</p>
                <AttributeSources sources={sources} onChange={setSources} />
              </>
            )}
            {group && (
              <p>
                {t('attributes.scope', { scopeLabel: scopeLabel(group.scope) })}
                {canPromote(group.scope) && (
                  <Button
                    type="button"
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    disabled={promote.isPending}
                    onClick={() => promote.mutate()}
                  >
                    {t('attributes.promote')}
                  </Button>
                )}
              </p>
            )}
            {error !== null && (
              <p className={styles.error} role="alert">
                {errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={
                save.isPending ||
                modelLanguage === undefined ||
                label.trim() === '' ||
                (!group && code === '')
              }
            >
              {group ? t('common.save') : t('common.create')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

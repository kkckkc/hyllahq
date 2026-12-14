import { roleLabel } from '../i18n/labels';
import { capabilityDescription, capabilityLabel } from '../i18n/labels';
import { t } from '../i18n/i18n';
import { CAPABILITIES, type Capability, capabilityProblem } from '@hyllahq/api-types/permissions';
import type { Role } from '@hyllahq/api-types/rolesContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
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
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import styles from './MembersPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** What a role needs to work; not something to untick. */
const REQUIRED: Capability = 'workspace.view';

/** Creates a custom role, or changes one. */
export const RoleDialog = ({ role, onClose }: { role: Role | null; onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(role?.label ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [capabilities, setCapabilities] = useState<Capability[]>(
    role?.capabilities ?? [REQUIRED, 'data.view']
  );
  const [error, setError] = useState<unknown>(null);

  const save = useMutation({
    mutationFn: async () => {
      if (role) {
        await api.roles.update({
          workspace,
          role: role.id,
          label,
          description,
          capabilities
        });
        return;
      }
      await api.roles.create({ workspace, label, description, capabilities });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['roles'] });
      // Changing what a role grants can change what the signed in user may do
      await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      await queryClient.invalidateQueries({ queryKey: ['members'] });
      onClose();
    },
    onError: setError
  });

  const toggle = (capability: Capability, on: boolean) => {
    const next = new Set(capabilities);
    if (on) {
      next.add(capability);
      // Editing records needs seeing them
      if (capability === 'data.edit') next.add('data.view');
    } else {
      next.delete(capability);
      if (capability === 'data.view') next.delete('data.edit');
    }
    setCapabilities(CAPABILITIES.filter(candidate => next.has(candidate)));
  };

  const problem = capabilityProblem(capabilities);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{role ? roleLabel(role) : t('members.newRole')}</DialogTitle>
          <DialogDescription>{t('members.aRoleIsASet')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input
                required
                autoFocus
                maxLength={80}
                value={label}
                onChange={event => setLabel(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel>{t('common.description')}</FieldLabel>
              <Input
                maxLength={300}
                value={description}
                onChange={event => setDescription(event.target.value)}
              />
            </Field>
            <div className={styles.roles}>
              {CAPABILITIES.map(capability => (
                <div key={capability}>
                  <Checkbox
                    checked={capabilities.includes(capability)}
                    disabled={capability === REQUIRED}
                    onCheckedChange={on => toggle(capability, on)}
                  >
                    {capabilityLabel(capability)}
                  </Checkbox>
                  <div className={styles.roleHint}>{capabilityDescription(capability)}</div>
                </div>
              ))}
            </div>
            {error !== null && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={save.isPending || label.trim() === '' || problem !== null}
            >
              {role ? t('common.save') : t('common.create')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

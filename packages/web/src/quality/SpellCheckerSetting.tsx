import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './QualityPage.module.css';
import { qualitySettingsQuery } from './qualityQueries';

const DEFAULT = 'default';

/** Which spell checker the workspace uses: the server's, or one of its installed bundles. */
export const SpellCheckerSetting = ({ canEdit }: { canEdit: boolean }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const settings = useQuery(qualitySettingsQuery(workspace));
  const save = useMutation({
    mutationFn: (code: string | null) =>
      api.quality.updateSettings({ workspace, spell_checker: code }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['quality', workspace] })
  });
  const data = settings.data;
  if (!data || (data.options.length === 0 && data.spell_checker === null)) return null;

  const items = [
    {
      value: DEFAULT,
      label: t('quality.serverSpellChecker', { code: data.default_spell_checker })
    },
    ...data.options.map(option => ({ value: option.code, label: option.label }))
  ];
  return (
    <section className={styles.section} aria-labelledby="spell-checker">
      <h2 id="spell-checker" className={styles.heading}>
        {t('quality.spellChecker')}
      </h2>
      <Select
        items={items}
        value={data.spell_checker ?? DEFAULT}
        disabled={!canEdit || save.isPending}
        onValueChange={value => save.mutate(value === DEFAULT ? null : String(value))}
      >
        <SelectTrigger aria-label={t('quality.spellChecker')} size="sm" />
        <SelectContent>
          {items.map(item => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {(settings.error ?? save.error) && (
        <p role="alert">{errorMessage(settings.error ?? save.error)}</p>
      )}
    </section>
  );
};

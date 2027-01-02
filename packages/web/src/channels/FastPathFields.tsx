import type { Channel } from '@hyllahq/api-types/channelsContract';
import { FAST_PATH_MINUTES, type FastPath } from '@hyllahq/api-types/deliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { useQuery } from '@tanstack/react-query';
import { attributesQuery } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import { ChoiceSelect } from './ChoiceSelect';
import { type ExportField, exportFieldsOf } from './deliveryTemplateDraft';

/** The chosen fields, each with a way to remove it, and a list to add one from. */
const FieldList = ({
  label,
  fields,
  chosen,
  taken,
  required,
  onChange
}: {
  label: string;
  fields: ExportField[];
  chosen: string[];
  /** Fields that cannot be added. */
  taken: string[];
  required?: boolean;
  onChange: (chosen: string[]) => void;
}) => (
  <Field>
    <FieldLabel>{label}</FieldLabel>
    {chosen.map(key => {
      // A field saved earlier may be one the channel no longer offers
      const name = fields.find(field => field.key === key)?.label ?? key;
      return (
        <div key={key} className={styles.link}>
          <span>{name}</span>
          <Button
            type="button"
            variant="ghost"
            tone="neutral"
            size="sm"
            aria-label={t('channels.fastPathRemoveField', { field: name })}
            onClick={() => onChange(chosen.filter(other => other !== key))}
          >
            {t('common.remove')}
          </Button>
        </div>
      );
    })}
    <ChoiceSelect
      label={label}
      value=""
      items={fields
        .filter(field => !taken.includes(field.key))
        .map(field => ({ value: field.key, label: field.label }))}
      placeholder={t('channels.fastPathAddField')}
      required={
        required && chosen.length === 0
          ? { name: 'fast_path_field', placeholder: t('channels.fastPathAddField') }
          : undefined
      }
      onChange={key => onChange([...chosen, key])}
    />
  </Field>
);

/** Which fields a target is sent changes of between its full deliveries. */
export const FastPathFields = ({
  channel,
  only,
  value,
  onChange
}: {
  channel: Channel;
  /** The only fields to choose from, of a target that finds its records on its own. */
  only?: string[] | undefined;
  value: FastPath | null;
  onChange: (value: FastPath | null) => void;
}) => {
  const attributes = useQuery(attributesQuery(useWorkspaceId()));
  const fields = exportFieldsOf(channel, attributes.data ?? []).filter(
    field => only?.includes(field.key) ?? true
  );
  const taken = value === null ? [] : [...value.fields, ...value.key_fields];
  return (
    <Fieldset>
      <FieldsetLegend>{t('channels.fastPath')}</FieldsetLegend>
      <label className={styles.inline}>
        <input
          type="checkbox"
          checked={value !== null}
          onChange={event => onChange(event.target.checked ? { fields: [], key_fields: [] } : null)}
        />
        {t('channels.fastPathEnabled', { minutes: FAST_PATH_MINUTES })}
      </label>
      {value !== null && (
        <>
          <p className={styles.muted}>{t('channels.fastPathHint')}</p>
          <FieldList
            label={t('channels.fastPathUpdated')}
            fields={fields}
            chosen={value.fields}
            taken={taken}
            required
            onChange={chosen => onChange({ ...value, fields: chosen })}
          />
          {only === undefined && (
            <FieldList
              label={t('channels.fastPathKeys')}
              fields={fields}
              chosen={value.key_fields}
              taken={taken}
              onChange={chosen => onChange({ ...value, key_fields: chosen })}
            />
          )}
        </>
      )}
    </Fieldset>
  );
};

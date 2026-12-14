import { t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import {
  isValidPattern,
  type TextFormat,
  textFormatLabels,
  textFormats
} from '@hyllahq/api-types/validation';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import styles from '../attributes/AttributeDialog.module.css';
import { severityOf, textDrafts, textGrid, uniqueOf } from './drafts';
import { LengthFields } from './LengthFields';
import { TextInput } from './TextInput';
import { defineWidget, type InputProps, type SettingsProps } from './widget';

type Config = Extract<Attribute, { type: 'text' }>['config'];

const ValueField = (props: InputProps) => (
  <TextInput
    {...props}
    maxLength={props.attribute.type === 'text' ? props.attribute.config.max_length : undefined}
  />
);

const Settings = (props: SettingsProps) => {
  const { draft, change } = props;
  return (
    <>
      <LengthFields {...props} />
      <div className={styles.row}>
        <Field>
          <FieldLabel>{t('attributeTypes.patternOptional')}</FieldLabel>
          <Input
            value={draft.pattern}
            placeholder="^[A-Z0-9-]+$"
            onChange={event => change({ pattern: event.target.value })}
          />
          {draft.pattern !== '' && !isValidPattern(draft.pattern) ? (
            <FieldDescription>{t('attributeTypes.notAValidRegularExpression')}</FieldDescription>
          ) : (
            <FieldDescription>{t('attributeTypes.theWholeValueMustMatch')}</FieldDescription>
          )}
        </Field>
        <Field>
          <FieldLabel>{t('attributeTypes.messageWhenItDoesNot')}</FieldLabel>
          <Input
            value={draft.patternMessage}
            disabled={draft.pattern === ''}
            onChange={event => change({ patternMessage: event.target.value })}
          />
        </Field>
      </div>
      <Field>
        <FieldLabel>{t('common.format')}</FieldLabel>
        <Select
          value={draft.format === '' ? 'none' : draft.format}
          items={[
            { value: 'none', label: t('attributeTypes.anyText') },
            ...textFormats.map(value => ({
              value,
              label: textFormatLabels[value]
            }))
          ]}
          onValueChange={value =>
            change({
              format: value === null || value === 'none' ? '' : (value as TextFormat)
            })
          }
        >
          <SelectTrigger />
          <SelectContent>
            <SelectItem value="none">{t('attributeTypes.anyText')}</SelectItem>
            {textFormats.map(format => (
              <SelectItem key={format} value={format}>
                {textFormatLabels[format]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>{t('attributeTypes.builtInChecksIncludingThe')}</FieldDescription>
      </Field>
    </>
  );
};

export const textWidget = defineWidget<Config>({
  Input: ValueField,
  ...textDrafts,
  settings: {
    fromConfig: config => ({
      minLength: config.min_length ?? null,
      maxLength: config.max_length ?? null,
      pattern: config.pattern ?? '',
      patternMessage: config.pattern_message ?? '',
      format: config.format ?? '',
      unique: config.unique ?? false
    }),
    toConfig: draft => ({
      ...(draft.minLength === null ? {} : { min_length: draft.minLength }),
      ...(draft.maxLength === null ? {} : { max_length: draft.maxLength }),
      ...(draft.pattern === '' ? {} : { pattern: draft.pattern }),
      ...(draft.pattern === '' || draft.patternMessage === ''
        ? {}
        : { pattern_message: draft.patternMessage }),
      ...(draft.format === '' ? {} : { format: draft.format }),
      ...uniqueOf(draft),
      ...severityOf(draft)
    }),
    Component: Settings,
    unique: true,
    severity: true
  },
  sample: () => [t('attributeTypes.sampleText'), ''],
  grid: textGrid
});

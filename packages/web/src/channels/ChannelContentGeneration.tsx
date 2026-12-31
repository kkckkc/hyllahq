import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { CONTENT_KINDS, type ContentGeneration } from '@hyllahq/api-types/channelsContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { t } from '../i18n/i18n';
import { ChoiceSelect } from './ChoiceSelect';

export const emptyContentGeneration: ContentGeneration = {
  tone: '',
  title: null,
  description: null,
  bullets: null
};

export const ChannelContentGeneration = ({
  value,
  attributes,
  onChange
}: {
  value: ContentGeneration;
  attributes: Attribute[];
  onChange: (value: ContentGeneration) => void;
}) => (
  <Fieldset>
    <FieldsetLegend>{t('ai.contentGeneration')}</FieldsetLegend>
    <Field>
      <FieldLabel>{t('ai.tone')}</FieldLabel>
      <Input
        value={value.tone}
        maxLength={2000}
        onChange={event => onChange({ ...value, tone: event.target.value })}
      />
    </Field>
    {CONTENT_KINDS.map(kind => {
      const target = value[kind];
      const choices = attributes.filter(
        attribute =>
          !attribute.archived &&
          attribute.scopable &&
          attribute.localizable &&
          (kind === 'bullets'
            ? attribute.type === 'rich_text'
            : ['text', 'rich_text'].includes(attribute.type)) &&
          !CONTENT_KINDS.some(other => other !== kind && value[other]?.attribute === attribute.code)
      );
      return (
        <Fieldset key={kind}>
          <FieldsetLegend>{t(`ai.contentKind.${kind}`)}</FieldsetLegend>
          <Field>
            <FieldLabel>{t('ai.contentAttribute')}</FieldLabel>
            <ChoiceSelect
              label={t('ai.contentAttribute')}
              value={target?.attribute ?? ''}
              items={[
                { value: '', label: t('common.none') },
                ...(target && !choices.some(attribute => attribute.code === target.attribute)
                  ? [{ value: target.attribute, label: target.attribute }]
                  : []),
                ...choices.map(({ code, label }) => ({ value: code, label: `${label} (${code})` }))
              ]}
              onChange={attribute => {
                if (kind === 'bullets') {
                  onChange({
                    ...value,
                    bullets: attribute
                      ? {
                          max_length: 1000,
                          max_bullets: 5,
                          max_bullet_length: 150,
                          ...value.bullets,
                          attribute
                        }
                      : null
                  });
                } else {
                  onChange({
                    ...value,
                    [kind]: attribute
                      ? { max_length: kind === 'title' ? 120 : 2000, ...target, attribute }
                      : null
                  });
                }
              }}
            />
          </Field>
          {target && (
            <Field>
              <FieldLabel>{t('ai.contentMaxLength')}</FieldLabel>
              <Input
                type="number"
                min={1}
                max={100000}
                required
                value={target.max_length === 0 ? '' : target.max_length}
                onChange={event =>
                  onChange({
                    ...value,
                    [kind]: { ...target, max_length: Number(event.target.value) }
                  })
                }
              />
            </Field>
          )}
          {kind === 'bullets' && value.bullets && (
            <>
              <Field>
                <FieldLabel>{t('ai.contentMaxBullets')}</FieldLabel>
                <Input
                  type="number"
                  min={1}
                  max={50}
                  required
                  value={value.bullets.max_bullets === 0 ? '' : value.bullets.max_bullets}
                  onChange={event =>
                    onChange({
                      ...value,
                      bullets: { ...value.bullets!, max_bullets: Number(event.target.value) }
                    })
                  }
                />
              </Field>
              <Field>
                <FieldLabel>{t('ai.contentMaxBulletLength')}</FieldLabel>
                <Input
                  type="number"
                  min={1}
                  max={10000}
                  required
                  value={
                    value.bullets.max_bullet_length === 0 ? '' : value.bullets.max_bullet_length
                  }
                  onChange={event =>
                    onChange({
                      ...value,
                      bullets: { ...value.bullets!, max_bullet_length: Number(event.target.value) }
                    })
                  }
                />
              </Field>
            </>
          )}
        </Fieldset>
      );
    })}
  </Fieldset>
);

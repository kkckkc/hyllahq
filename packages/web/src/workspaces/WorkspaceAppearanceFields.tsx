import { t } from '../i18n/i18n';
import {
  WORKSPACE_COLOURS,
  WORKSPACE_ENVIRONMENTS,
  type WorkspaceColour,
  type WorkspaceEnvironment
} from '@hyllahq/api-types/workspacesContract';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Radio, RadioGroup } from '@hyllahq/components/RadioGroup';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import type { CSSProperties } from 'react';
import { COLOUR_HUES, colourLabel, environmentLabel } from './WorkspaceAvatar';
import styles from './WorkspaceAppearanceFields.module.css';

const NONE = 'none';

/** Lets an administrator mark a workspace as production, staging or demo and pick its avatar colour. */
export const WorkspaceAppearanceFields = ({
  environment,
  colour,
  onEnvironmentChange,
  onColourChange
}: {
  environment: WorkspaceEnvironment | null;
  colour: WorkspaceColour | null;
  onEnvironmentChange: (environment: WorkspaceEnvironment | null) => void;
  onColourChange: (colour: WorkspaceColour | null) => void;
}) => {
  const environments = [
    { value: NONE, label: t('workspaces.environmentNone') },
    ...WORKSPACE_ENVIRONMENTS.map(value => ({
      value: value as string,
      label: environmentLabel(value)
    }))
  ];
  return (
    <>
      <Field>
        <FieldLabel>{t('workspaces.environment')}</FieldLabel>
        <Select
          items={environments}
          value={environment ?? NONE}
          onValueChange={next =>
            onEnvironmentChange(
              WORKSPACE_ENVIRONMENTS.find(candidate => candidate === next) ?? null
            )
          }
        >
          <SelectTrigger aria-label={t('workspaces.environment')} />
          <SelectContent>
            {environments.map(item => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>{t('workspaces.environmentHelp')}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel>{t('workspaces.avatarColour')}</FieldLabel>
        <RadioGroup
          orientation="row"
          aria-label={t('workspaces.avatarColour')}
          value={colour ?? NONE}
          onValueChange={next =>
            onColourChange(WORKSPACE_COLOURS.find(candidate => candidate === next) ?? null)
          }
        >
          <Radio value={NONE} aria-label={t('workspaces.colourAutomatic')}>
            {t('workspaces.colourAutomatic')}
          </Radio>
          {WORKSPACE_COLOURS.map(value => (
            <Radio key={value} value={value} aria-label={colourLabel(value)}>
              <span
                className={styles.swatch}
                style={{ '--swatch-hue': COLOUR_HUES[value] } as CSSProperties}
                aria-hidden="true"
              />
              {colourLabel(value)}
            </Radio>
          ))}
        </RadioGroup>
      </Field>
    </>
  );
};

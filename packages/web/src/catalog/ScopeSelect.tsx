import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { t } from '../i18n/i18n';
import { type ContentScope, type ScopeChoice, scopeFromId, scopeId } from './contentScope';

/** Picks whose content to show or edit, with channels listed below the catalog they are in. */
export const ScopeSelect = ({
  choices,
  scope,
  size,
  showLabel = true,
  onChange
}: {
  choices: readonly ScopeChoice[];
  scope: ContentScope;
  size?: 'sm' | 'md';
  /** Whether the trigger shows what the choice is for, besides naming it for screen readers */
  showLabel?: boolean;
  onChange: (scope: ContentScope) => void;
}) => (
  <Select
    items={choices.map(choice => ({ value: choice.value, label: choice.fullLabel }))}
    value={scopeId(scope)}
    onValueChange={value => onChange(scopeFromId(String(value)))}
  >
    <SelectTrigger
      size={size}
      aria-label={t('catalog.contentScope')}
      label={showLabel ? t('catalog.contentScope') : undefined}
    />
    <SelectContent>
      {choices.map(choice => (
        <SelectItem
          key={choice.value}
          value={choice.value}
          nested={choice.nested}
          disabled={choice.disabled}
          aria-label={choice.fullLabel}
        >
          {choice.label}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
);

/** The same choices as options of a native select, which cannot be styled and so indents by text. */
export const ScopeOptions = ({ choices }: { choices: readonly ScopeChoice[] }) =>
  choices.map(choice => (
    <option
      key={choice.value}
      value={choice.value}
      disabled={choice.disabled}
      aria-label={choice.fullLabel}
    >
      {choice.nested ? `\u00a0\u00a0\u00a0\u00a0${choice.label}` : choice.label}
    </option>
  ));

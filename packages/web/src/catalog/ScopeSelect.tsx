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

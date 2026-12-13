import { CellError } from '@hyllahq/api-types/attributeTypes/definition';
import type { AttributeTypeDefinition } from '@hyllahq/api-types/attributeTypes/definition';
import { Input } from '@hyllahq/components/Input';
import { isEmptyDraft } from './drafts';
import type { AttributeWidget, GridWidget, InputProps } from './widget';

/*
 * What a plugin's widget is built from, and what stands in for a type that has none.
 */

/** Keeps the value as it is; the plugin's input edits `draft.value`. */
export const customDrafts = {
  draftFrom: (value: unknown) => ({ kind: 'custom' as const, value }),
  valueFrom: (draft: { kind: string; value?: unknown }) => draft.value,
  isEmpty: isEmptyDraft
};

/** Keeps all settings in `draft.custom`, where the plugin's settings component edits them. */
export const customSettings = {
  fromConfig: (config: unknown) => ({ custom: config as Record<string, unknown> }),
  toConfig: (draft: { custom: Record<string, unknown> }) => draft.custom
};

/** Grid editing through the CSV cells of the type, so it reads what an export writes. */
export const cellGrid = <Config,>(
  definition: Pick<AttributeTypeDefinition<Config>, 'toCell' | 'fromCell'>
): GridWidget<Config> => {
  const read = (text: string, config: Config) => {
    try {
      return { value: definition.fromCell(text, config), problem: null };
    } catch (error) {
      if (!(error instanceof CellError)) throw error;
      return { value: text, problem: error.message };
    }
  };
  return {
    textOf: (value, config) =>
      value === undefined || value === null ? '' : definition.toCell(value, config),
    draftOf: (text, config) => ({
      kind: 'custom',
      value: text === '' ? '' : read(text, config).value
    }),
    check: (text, config) => read(text, config).problem
  };
};

const ReadOnly = ({ attribute, draft }: InputProps) => (
  <Input
    aria-label={attribute.label}
    readOnly
    value={
      draft.kind === 'custom' && draft.value !== undefined && draft.value !== null
        ? JSON.stringify(draft.value)
        : ''
    }
  />
);

/** For an attribute whose type is not installed in the web app: shown as stored, not editable. */
export const unknownWidget: AttributeWidget = {
  Input: ReadOnly,
  ...customDrafts,
  settings: customSettings,
  sample: () => ['', '']
};

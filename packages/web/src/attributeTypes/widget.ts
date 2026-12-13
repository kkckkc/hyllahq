import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { ComponentType } from 'react';
import type { Draft } from '../attributes/attributeDraft';
import type { ValueDraft } from '../catalog/valueDraft';

export type InputProps = {
  attribute: Attribute;
  draft: ValueDraft;
  disabled: boolean;
  /** The language the value is written in, for the browser's spell checking */
  lang?: string;
  onChange: (draft: ValueDraft) => void;
};

export type SettingsProps = {
  draft: Draft;
  editing: boolean;
  change: (change: Partial<Draft>) => void;
};

/** How the grid edits a type as text. */
export type GridWidget<Config = unknown> = {
  /** The text of a stored value; empty when there is none */
  textOf(value: unknown, config: Config): string;
  draftOf(text: string, config: Config): ValueDraft;
  /** A first pass on what was typed; the server does the real validating */
  check?(text: string, config: Config): string | null;
  input?: 'date';
  /** Offered in a list instead of a text box */
  options?(config: Config): { value: string; label: string }[];
};

/**
 * The web half of an attribute type: how its values and settings are edited. The members are
 * methods so that widgets of different configs fit in one registry.
 */
export type AttributeWidget<Config = unknown> = {
  /** The input of one value */
  Input: ComponentType<InputProps>;
  /** What the input holds for a stored value, or for none */
  draftFrom(value: unknown, config: Config): ValueDraft;
  /** The value to send; only asked for a draft that is not empty */
  valueFrom(draft: ValueDraft, config: Config): unknown;
  /** Whether the draft stands for no value, so that the stored one is removed */
  isEmpty(draft: ValueDraft): boolean;
  settings: {
    /** The form fields that hold the settings; a plugin keeps them all in `custom` */
    fromConfig(config: Config): Partial<Draft>;
    toConfig(draft: Draft): Record<string, unknown>;
    Component?: ComponentType<SettingsProps>;
    /** Offers the switch that makes values unique */
    unique?: boolean;
    /** Offers the switch that only warns about broken rules */
    severity?: boolean;
    /** The type has settings that the editor does not offer yet */
    hidden?: boolean;
  };
  /** What a value looks like in the preview of the editor: sample text and a unit or marker */
  sample(draft: Draft): [string, string];
  /** Left out for types that are only edited on the record's own page */
  grid?: GridWidget<Config>;
};

export const defineWidget = <Config>(widget: AttributeWidget<Config>) => widget;

import type { AttributeTypeDefinition } from '@hyllahq/api-types/attributeTypes/definition';
import { registerAttributeWidget } from './attributeTypes/registry';
import type { AttributeWidget } from './attributeTypes/widget';

/** The web half of a plugin. See `docs/attribute-types.md`. */
export type WebPlugin = {
  code: string;
  attributeTypes?: { definition: AttributeTypeDefinition; widget: AttributeWidget }[];
};

/** The plugins built into the web app. A plugin is added by listing its web half here. */
export const plugins: WebPlugin[] = [];

export const installPlugins = (installed: readonly WebPlugin[]) => {
  for (const plugin of installed) {
    for (const { definition, widget } of plugin.attributeTypes ?? []) {
      registerAttributeWidget(plugin.code, definition, widget);
    }
  }
};

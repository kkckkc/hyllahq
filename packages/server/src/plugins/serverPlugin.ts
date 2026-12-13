import type { AttributeType } from '@hyllahq/api-types/attributesContract';
import type { AttributeTypeDefinition } from '@hyllahq/api-types/attributeTypes/definition';
import { registerAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import {
  registerServerAttributeType,
  type ServerAttributeType
} from '../domain/attributes/serverAttributeTypes';
import type { PluginEntityType } from '../domain/entities/entityTypeRegistry';
import type { SpellChecker } from '../spellcheck/spellChecker';
import { registerSpellChecker } from '../spellcheck/spellCheckerRegistry';

/** Codes are given without the plugin prefix, which is added when the item is installed. */
export type PluginAttributeGroup = { code: string; label: string };

export type PluginAttribute = {
  code: string;
  label: string;
  description?: string;
  /** A core type, or the full code of a plugin's type, such as `dpp.gtin` */
  type: AttributeType;
  config: Record<string, unknown>;
  /** Codes of the plugin's own groups */
  groups?: string[];
  localizable?: boolean;
  scopable?: boolean;
  overridable?: boolean;
  key_attribute?: boolean;
};

/** The server half of a plugin: what it adds to the installation. See `docs/attribute-types.md`. */
export type ServerPlugin = {
  /** Prefixes everything the plugin adds */
  code: string;
  attributeTypes?: { definition: AttributeTypeDefinition; server?: ServerAttributeType }[];
  attributeGroups?: PluginAttributeGroup[];
  attributes?: PluginAttribute[];
  /** `baseGroups` are full group codes, so a plugin's own are written `<plugin>.<code>` */
  entityTypes?: PluginEntityType[];
  /** Chosen with `SPELLCHECK_PROVIDER=<plugin>.<code>` */
  spellCheckers?: { code: string; create: () => Omit<SpellChecker, 'code'> }[];
};

const installed = new Map<string, ServerPlugin>();

/**
 * Makes the attribute types of the plugins known to this process. Every process that reads or
 * writes values installs them before it starts.
 */
export const installPlugins = (plugins: readonly ServerPlugin[]) => {
  for (const plugin of plugins) {
    const earlier = installed.get(plugin.code);
    if (earlier !== undefined && earlier !== plugin) {
      throw new Error(`Plugin '${plugin.code}' is already installed`);
    }
    for (const { definition, server } of plugin.attributeTypes ?? []) {
      const code = registerAttributeType(plugin.code, definition);
      if (server) registerServerAttributeType(code, server);
    }
    for (const { code, create } of plugin.spellCheckers ?? []) {
      registerSpellChecker(plugin.code, code, create);
    }
    installed.set(plugin.code, plugin);
  }
};

export const listInstalledPlugins = () => [...installed.values()];

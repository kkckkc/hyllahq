import type { AttributeType } from '@hyllahq/api-types/attributesContract';
import type { AttributeTypeDefinition } from '@hyllahq/api-types/attributeTypes/definition';
import { registerAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import type { z } from 'zod';
import {
  registerServerAttributeType,
  type ServerAttributeType
} from '../domain/attributes/serverAttributeTypes';
import type { PluginEntityType } from '../domain/entities/entityTypeRegistry';
import type { SpellChecker } from '../spellcheck/spellChecker';
import { registerSpellChecker } from '../spellcheck/spellCheckerRegistry';
import type { PluginAiProvider } from './aiProviders';
import type { PluginConnector } from './connectors';
import type { PluginDam } from './dams';
import type { PluginNotificationChannel } from './notificationChannels';
import type { PluginRule } from './rules';
import type { PluginTranslationService } from './translationServices';

/** Codes are given without the plugin prefix, which is added when the item is installed. */
export type PluginAttributeGroup = { code: string; label: string };

export type PluginAttribute = {
  code: string;
  label: string;
  description?: string;
  /** A core type, or the full code of a plugin's type, such as `dpp.gtin` */
  type: AttributeType;
  config: Record<string, unknown>;
  /** Codes of the plugin's own groups, at least one */
  groups: string[];
  localizable?: boolean;
  scopable?: boolean;
  overridable?: boolean;
  key_attribute?: boolean;
};

/** The server half of a plugin: what it adds to the installation. See `docs/plugins.md`. */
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
  /** The settings of the plugin, read from `PLUGIN_CONFIG`; without it the plugin takes none */
  configSchema?: z.ZodType;
  rules?: PluginRule[];
  connectors?: PluginConnector[];
  dams?: PluginDam[];
  aiProviders?: PluginAiProvider[];
  translationServices?: PluginTranslationService[];
  notificationChannels?: PluginNotificationChannel[];
};

const installed = new Map<string, { plugin: ServerPlugin; config: unknown }>();

const codePattern = /^[a-z][a-z0-9_]*$/;
/** What the name part of a source such as `rule:<plugin>.<code>` may be */
const MAX_SOURCE_NAME = 48;

const checkCodes = (plugin: ServerPlugin) => {
  if (!codePattern.test(plugin.code) || plugin.code === 'sandbox') {
    throw new Error(`Invalid plugin code '${plugin.code}'`);
  }
  for (const [kind, items] of [
    ['rule', plugin.rules],
    ['connector', plugin.connectors],
    ['DAM', plugin.dams],
    ['AI provider', plugin.aiProviders],
    ['translation service', plugin.translationServices],
    ['notification channel', plugin.notificationChannels]
  ] as const) {
    const seen = new Set<string>();
    for (const { code } of items ?? []) {
      const full = `${plugin.code}.${code}`;
      if (!codePattern.test(code) || full.length > MAX_SOURCE_NAME) {
        throw new Error(
          `Invalid ${kind} code '${full}': use lower case letters, digits and underscores, at most ${MAX_SOURCE_NAME} characters with the prefix`
        );
      }
      if (seen.has(code)) throw new Error(`The ${kind} '${full}' is declared twice`);
      seen.add(code);
    }
  }
};

/** Every attribute is in a group of the plugin, so that its types and families can use it. */
const checkAttributeGroups = (plugin: ServerPlugin) => {
  const declared = new Set((plugin.attributeGroups ?? []).map(group => group.code));
  for (const { code, groups } of plugin.attributes ?? []) {
    const full = `${plugin.code}.${code}`;
    // Plugins may be plain JavaScript, which can leave the groups out
    if (!groups?.length) {
      throw new Error(`Attribute '${full}' must be in an attribute group of the plugin`);
    }
    const unknown = groups.find(group => !declared.has(group));
    if (unknown !== undefined) {
      throw new Error(
        `Attribute '${full}' names the attribute group '${unknown}', which the plugin does not declare`
      );
    }
  }
};

const readConfig = (plugin: ServerPlugin, raw: unknown) => {
  if (!plugin.configSchema) {
    if (raw !== undefined) throw new Error(`Plugin '${plugin.code}' takes no configuration`);
    return undefined;
  }
  const result = plugin.configSchema.safeParse(raw ?? {});
  if (!result.success) {
    throw new Error(`Invalid configuration of plugin '${plugin.code}': ${result.error.message}`);
  }
  return result.data;
};

/**
 * Makes what the plugins add known to this process. Every process that reads or writes values
 * installs them before it starts, with the settings from `PLUGIN_CONFIG` by plugin code.
 */
export const installPlugins = (
  plugins: readonly ServerPlugin[],
  config: Readonly<Record<string, unknown>> = {}
) => {
  const unknown = Object.keys(config).find(code => !plugins.some(plugin => plugin.code === code));
  if (unknown !== undefined) {
    throw new Error(`PLUGIN_CONFIG names '${unknown}', which is not an installed plugin`);
  }
  for (const plugin of plugins) {
    const earlier = installed.get(plugin.code);
    if (earlier !== undefined && earlier.plugin !== plugin) {
      throw new Error(`Plugin '${plugin.code}' is already installed`);
    }
    checkCodes(plugin);
    checkAttributeGroups(plugin);
    const settings = readConfig(plugin, config[plugin.code]);
    for (const { definition, server } of plugin.attributeTypes ?? []) {
      const code = registerAttributeType(plugin.code, definition);
      if (server) registerServerAttributeType(code, server);
    }
    for (const { code, create } of plugin.spellCheckers ?? []) {
      registerSpellChecker(plugin.code, code, create);
    }
    installed.set(plugin.code, { plugin, config: settings });
  }
};

export const listInstalledPlugins = () => [...installed.values()].map(({ plugin }) => plugin);

export const pluginConfig = (code: string) => installed.get(code)?.config;

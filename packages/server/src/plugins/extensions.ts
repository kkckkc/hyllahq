import { listInstalledPlugins, pluginConfig, type ServerPlugin } from './serverPlugin';

/** An item of a plugin, under its full code and with the settings of the plugin. */
export type Installed<T> = { code: string; item: T; config: unknown };

const installedOf = <T extends { code: string }>(
  pick: (plugin: ServerPlugin) => readonly T[] | undefined
): Installed<T>[] =>
  listInstalledPlugins().flatMap(plugin =>
    (pick(plugin) ?? []).map(item => ({
      code: `${plugin.code}.${item.code}`,
      item,
      config: pluginConfig(plugin.code)
    }))
  );

export const listRules = () => installedOf(plugin => plugin.rules);
export const listConnectors = () => installedOf(plugin => plugin.connectors);
export const listDams = () => installedOf(plugin => plugin.dams);
export const listAiProviders = () => installedOf(plugin => plugin.aiProviders);
export const listTranslationServices = () => installedOf(plugin => plugin.translationServices);

export const findConnector = (code: string) => listConnectors().find(found => found.code === code);
export const findDam = (code: string) => listDams().find(found => found.code === code);
export const findAiProvider = (code: string) =>
  listAiProviders().find(found => found.code === code);
export const findTranslationService = (code: string) =>
  listTranslationServices().find(found => found.code === code);

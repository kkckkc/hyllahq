/**
 * A rule derives the value of one attribute from others, and writes it as source
 * `rule:<plugin>.<code>`. It reads and writes values without a locale or channel.
 */
export type PluginRule<Config = unknown> = {
  /** The code without the plugin prefix */
  code: string;
  label: string;
  /** Full codes of the attributes whose values the rule is given; a change to one runs it */
  inputs: string[];
  /** Full code of the attribute the rule sets */
  target: string;
  /**
   * The value of the target, or undefined for none. `values` is by attribute code and leaves out
   * what the record has no value for. Runs inside the write that caused it, so it is synchronous
   * and must be quick. A method so that rules of different configs fit in one list.
   */
  derive(values: Readonly<Record<string, unknown>>, config: Config): unknown;
};

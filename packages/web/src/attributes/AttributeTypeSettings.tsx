import { Switch } from '@hyllahq/components/Switch';
import { widgetOf } from '../attributeTypes/registry';
import type { SettingsProps } from '../attributeTypes/widget';

/** The settings of a type, then the switches that decide how its rules are enforced. */
export const TypeSettings = (props: SettingsProps) => {
  const { draft, change } = props;
  const { Component, unique, severity } = widgetOf(draft.type).settings;
  return (
    <>
      {Component && <Component {...props} />}
      {unique && (
        <Switch checked={draft.unique} onCheckedChange={unique => change({ unique })}>
          Unique <span>· no other record may hold the same value</span>
        </Switch>
      )}
      {severity && (
        <Switch
          checked={draft.severity === 'warning'}
          onCheckedChange={warning => change({ severity: warning ? 'warning' : 'error' })}
        >
          Only warn <span>· save values that break a rule and flag the record</span>
        </Switch>
      )}
    </>
  );
};

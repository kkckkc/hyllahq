import { t } from '../i18n/i18n';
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
          {t('attributes.unique')} <span>{t('attributes.noOtherRecordMayHold')}</span>
        </Switch>
      )}
      {severity && (
        <Switch
          checked={draft.severity === 'warning'}
          onCheckedChange={warning => change({ severity: warning ? 'warning' : 'error' })}
        >
          {t('attributes.onlyWarn')} <span>{t('attributes.saveValuesThatBreakA')}</span>
        </Switch>
      )}
    </>
  );
};

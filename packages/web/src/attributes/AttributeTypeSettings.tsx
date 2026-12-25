import { t } from '../i18n/i18n';
import { Switch } from '@hyllahq/components/Switch';
import { widgetOf } from '../attributeTypes/registry';
import { SettingRow, SettingsGrid } from '../attributeTypes/SettingsGrid';
import type { SettingsProps } from '../attributeTypes/widget';

/** The settings of a type, then the switches that decide how its rules are enforced. */
export const TypeSettings = (props: SettingsProps) => {
  const { draft, change } = props;
  const { Component, unique, severity } = widgetOf(draft.type).settings;
  return (
    <>
      {Component && <Component {...props} />}
      {(unique || severity) && (
        <SettingsGrid>
          {unique && (
            <SettingRow
              label={t('attributes.unique')}
              descriptionIn="label"
              description={t('attributes.noOtherRecordMayHold')}
            >
              <Switch checked={draft.unique} onCheckedChange={unique => change({ unique })} />
            </SettingRow>
          )}
          {severity && (
            <SettingRow
              label={t('attributes.onlyWarn')}
              descriptionIn="label"
              description={t('attributes.saveValuesThatBreakA')}
            >
              <Switch
                checked={draft.severity === 'warning'}
                onCheckedChange={warning => change({ severity: warning ? 'warning' : 'error' })}
              />
            </SettingRow>
          )}
        </SettingsGrid>
      )}
    </>
  );
};

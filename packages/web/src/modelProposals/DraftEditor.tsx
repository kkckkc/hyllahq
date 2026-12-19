import { t } from '../i18n/i18n';
import type { AttributeType } from '@hyllahq/api-types/attributesContract';
import type { ModelDraft } from '@hyllahq/api-types/modelProposalContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { typeLabel } from '../i18n/labels';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { AttributeSettingsDialog } from './AttributeSettingsDialog';
import { CodeInput, ExistingBadge, LabelInput } from './DraftItemFields';
import {
  attributesByGroup,
  changeAttribute,
  configureAttribute,
  type DraftAttribute,
  type DraftSection,
  itemKey,
  localizeColumn,
  PROPOSED_TYPES,
  relabelItem,
  renameItem,
  retypeAttribute,
  type Review,
  toggleItem
} from './proposalDraft';
import styles from './SuggestModelPage.module.css';

type Listed = { attribute: DraftAttribute; index: number };

/** The proposal as a person changes it: what to create, and under which names and types. */
export const DraftEditor = ({
  review,
  included,
  onChange
}: {
  review: Review;
  /** What is created of it now */
  included: ModelDraft;
  onChange: (review: Review) => void;
}) => {
  const workspace = useWorkspaceId();
  const existingTypes = useQuery(entityTypesQuery(workspace)).data ?? [];
  const locales = useQuery(localesQuery(workspace)).data ?? [];
  const [configuring, setConfiguring] = useState<number | null>(null);
  const { draft, excluded } = review;
  const update = (next: ModelDraft) => onChange({ ...review, draft: next });
  const typeName = (code: string) =>
    draft.entity_types.find(type => type.code === code)?.label ?? code;

  const fields = (section: DraftSection, index: number, created: boolean) => {
    const { code, label, existing } = draft[section][index]!;
    return (
      <>
        <TableCell>
          <Checkbox
            aria-label={t('modelProposals.include', { item: label })}
            checked={!excluded.has(itemKey(section, index))}
            onCheckedChange={checked => onChange(toggleItem(review, section, index, checked))}
          />
        </TableCell>
        <TableCell data-left-out={!created || undefined}>
          <LabelInput
            label={label}
            code={code}
            existing={existing}
            onChange={next => update(relabelItem(draft, section, index, next))}
          />
        </TableCell>
        <TableCell>
          <CodeInput
            draft={draft}
            section={section}
            index={index}
            onRename={next => update(renameItem(draft, section, index, next))}
          />
        </TableCell>
        <TableCell>
          <ExistingBadge existing={existing} />
          {!created && <span className={styles.muted}> {t('modelProposals.leftOut')}</span>}
        </TableCell>
      </>
    );
  };
  const heads = (
    <>
      <TableHead>{t('modelProposals.use')}</TableHead>
      <TableHead>{t('common.name')}</TableHead>
      <TableHead>{t('common.code')}</TableHead>
      <TableHead>{t('common.status')}</TableHead>
    </>
  );

  const attributeTable = (label: string, attributes: readonly Listed[]) => (
    <Table size="sm" aria-label={label}>
      <TableHeader>
        <TableRow>
          {heads}
          <TableHead>{t('common.type')}</TableHead>
          <TableHead>{t('modelProposals.translated')}</TableHead>
          <TableHead>{t('modelProposals.fromColumns')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {attributes.map(({ attribute, index }) => {
          const columns = draft.columns.filter(column => column.attribute === attribute.code);
          return (
            <TableRow key={index}>
              {fields(
                'attributes',
                index,
                included.attributes.some(other => other.code === attribute.code)
              )}
              <TableCell>
                {attribute.existing ? (
                  typeLabel(attribute.type)
                ) : (
                  <div className={styles.inline}>
                    <select
                      className={styles.select}
                      aria-label={t('modelProposals.typeOf', { item: attribute.label })}
                      value={attribute.type}
                      onChange={event =>
                        update(retypeAttribute(draft, index, event.target.value as AttributeType))
                      }
                    >
                      {PROPOSED_TYPES.map(type => (
                        <option key={type} value={type}>
                          {typeLabel(type)}
                        </option>
                      ))}
                    </select>
                    {attribute.type !== 'boolean' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        tone="neutral"
                        aria-label={t('modelProposals.settingsOf', {
                          attribute: attribute.label
                        })}
                        onClick={() => setConfiguring(index)}
                      >
                        {t('common.settings')}
                      </Button>
                    )}
                  </div>
                )}
              </TableCell>
              <TableCell>
                <Checkbox
                  aria-label={t('modelProposals.translatedOf', { item: attribute.label })}
                  checked={attribute.localizable}
                  disabled={attribute.existing}
                  onCheckedChange={localizable =>
                    update(changeAttribute(draft, index, { localizable }))
                  }
                />
              </TableCell>
              <TableCell>
                {columns.map(column => (
                  <div key={column.column}>
                    {column.column}
                    {attribute.localizable && (
                      <>
                        {' '}
                        <select
                          className={styles.select}
                          aria-label={t('modelProposals.languageOf', { item: column.column })}
                          value={column.locale ?? ''}
                          onChange={event =>
                            update(localizeColumn(draft, column.column, event.target.value || null))
                          }
                        >
                          <option value="">{t('modelProposals.noLanguage')}</option>
                          {locales.map(locale => (
                            <option key={locale.code} value={locale.code}>
                              {locale.label}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                    <div className={styles.samples}>{column.samples.slice(0, 3).join(' · ')}</div>
                  </div>
                ))}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );

  const { groups, unchanged } = attributesByGroup(draft);
  const configured = configuring === null ? undefined : draft.attributes[configuring];
  const targets = [
    ...draft.entity_types,
    ...existingTypes.filter(type => !draft.entity_types.some(other => other.code === type.code))
  ];

  return (
    <>
      <section className={styles.section} aria-labelledby="proposal-types">
        <h2 id="proposal-types">{t('modelProposals.typesAndFamilies')}</h2>
        <Table size="sm" aria-labelledby="proposal-types">
          <TableHeader>
            <TableRow>
              {heads}
              <TableHead>{t('common.kind')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {draft.entity_types.map((type, index) => (
              <TableRow key={itemKey('entity_types', index)}>
                {fields(
                  'entity_types',
                  index,
                  included.entity_types.some(other => other.code === type.code)
                )}
                <TableCell>
                  {type.reference ? t('modelProposals.referenceEntity') : t('common.entityType')}
                </TableCell>
              </TableRow>
            ))}
            {draft.families.map((family, index) => (
              <TableRow key={itemKey('families', index)}>
                {fields(
                  'families',
                  index,
                  included.families.some(
                    other => other.code === family.code && other.entity_type === family.entity_type
                  )
                )}
                <TableCell>
                  {t('modelProposals.familyOf', { type: typeName(family.entity_type) })}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>

      <section className={styles.section} aria-labelledby="proposal-attributes">
        <h2 id="proposal-attributes">{t('common.attributes')}</h2>
        {groups.map(({ group, index, attributes }) => {
          const families = group.families.map(
            code =>
              draft.families.find(f => f.entity_type === group.entity_type && f.code === code)
                ?.label ?? code
          );
          return (
            <div key={itemKey('groups', index)} className={styles.group}>
              <Table size="sm" aria-label={t('modelProposals.groupOf', { group: group.label })}>
                <TableHeader>
                  <TableRow>
                    {heads}
                    <TableHead>{t('modelProposals.groupFor')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow>
                    {fields(
                      'groups',
                      index,
                      included.groups.some(other => other.code === group.code)
                    )}
                    <TableCell>
                      {families.length === 0
                        ? t('modelProposals.everyFamilyOf', { type: typeName(group.entity_type) })
                        : families.join(', ')}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
              {attributes.length > 0 && attributeTable(group.label, attributes)}
            </div>
          );
        })}
        {unchanged.length > 0 && (
          <div className={styles.group}>
            <h3>{t('modelProposals.alreadyInPlace')}</h3>
            {attributeTable(t('modelProposals.alreadyInPlace'), unchanged)}
          </div>
        )}
      </section>

      {configuring !== null && configured && (
        <AttributeSettingsDialog
          attribute={configured}
          entityTypes={targets}
          onSave={config => update(configureAttribute(draft, configuring, config))}
          onClose={() => setConfiguring(null)}
        />
      )}
    </>
  );
};

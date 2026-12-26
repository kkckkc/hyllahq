import { sharedScope } from './contentScope';
import { ScopeTabs } from './ScopeTabs';
import { t } from '../i18n/i18n';
import { ownershipLock } from './valueOwnership';
import type { CreateFieldErrors } from '@hyllahq/api-types/entitiesContract';
import { type EntityStatus, entityStatuses } from '@hyllahq/api-types/recordBasics';
import { Button } from '@hyllahq/components/Button';
import { ChevronDownIcon } from '@hyllahq/components/icons';
import { Menu, MenuCheckboxItem, MenuContent, MenuTrigger } from '@hyllahq/components/Menu';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import {
  attributeGroupsQuery,
  attributesQuery,
  errorMessage
} from '../attributes/attributeQueries';
import {
  channelsQuery,
  effectiveFamilyQuery,
  entityTypesQuery,
  familiesQuery,
  variantDefinitionsQuery
} from '../entities/entityTypeQueries';
import { scopeOf } from '@hyllahq/api-types/permissions';
import { useAccess } from '../auth/workspaceAccess';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { AttributeValueField } from './AttributeValueField';
import styles from './EntityDetailPage.module.css';
import { groupAttributes } from './entityValueGroups';
import { GroupNav, groupElementId, useActiveGroup } from './GroupNav';
import { type CellEdit, editKey, initialValues, sameDraft, valueCell } from './valueDraft';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const fieldErrors = (failure: unknown): CreateFieldErrors =>
  (failure as { data?: { field_errors?: CreateFieldErrors } } | null)?.data?.field_errors ?? {};

/** Creates a record: choose a family and a status, enter initial values, and save them together. */
export const NewEntityPage = ({
  entityTypeId,
  familyId
}: {
  entityTypeId: string;
  familyId: string | undefined;
}) => {
  const workspace = useWorkspaceId();
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const families = useQuery(familiesQuery(workspace, entityTypeId));
  const locales = useQuery(localesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const access = useAccess();
  // Users limited to some catalogs add records to those, and have to pick one
  const reach = access === undefined ? 'all' : scopeOf(access, 'data.edit');
  const pickable = (catalogs.data ?? []).filter(
    catalog => reach === 'all' || reach.includes(catalog.code)
  );
  const [catalogCodes, setCatalogCodes] = useState<string[]>([]);
  const attributes = useQuery(attributesQuery(workspace));
  const groups = useQuery(attributeGroupsQuery(workspace));
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const entityType = entityTypes.data?.find(type => type.id === entityTypeId);
  const familyList = families.data ?? [];
  const selectedFamily =
    familyList.find(family => family.id === familyId) ??
    familyList.find(family => family.is_default) ??
    familyList[0];
  const family = useQuery({
    ...effectiveFamilyQuery(workspace, selectedFamily?.id ?? ''),
    enabled: selectedFamily !== undefined
  });

  const definitions = useQuery({
    ...variantDefinitionsQuery(workspace, selectedFamily?.id ?? ''),
    enabled: selectedFamily !== undefined
  });
  const [definitionId, setDefinitionId] = useState<string | null>(null);
  // A definition belongs to one family, so the choice is dropped when the family changes
  const definitionList = definitions.data ?? [];
  const chosenDefinition = definitionList.find(candidate => candidate.id === definitionId)?.id;

  const [status, setStatus] = useState<EntityStatus>('draft');
  const [chosenScope, setScope] = useState(sharedScope);
  const [locale, setLocale] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, CellEdit>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  const channelList = channels.data ?? [];
  const inCatalogs = pickable.filter(catalog => catalogCodes.includes(catalog.code));
  // A catalog the record is no longer put in has no content to enter
  const scope =
    chosenScope.catalog === '*' || catalogCodes.includes(chosenScope.catalog)
      ? chosenScope
      : sharedScope;
  const selectedChannel = channelList.find(candidate => candidate.code === scope.channel);
  const localeList = useMemo(() => {
    const all = (locales.data ?? []).filter(candidate => candidate.enabled);
    return selectedChannel && selectedChannel.locale_codes.length > 0
      ? all.filter(candidate => selectedChannel.locale_codes.includes(candidate.code))
      : all;
  }, [locales.data, selectedChannel]);
  const activeLocale =
    localeList.find(candidate => candidate.code === locale)?.code ?? localeList[0]?.code ?? null;

  const sections = useMemo(
    () =>
      groupAttributes(
        family.data?.attribute_ids ?? [],
        attributes.data ?? [],
        groups.data ?? [],
        family.data?.group_ids ?? []
      ),
    [family.data, attributes.data, groups.data]
  );

  const { activeGroup, setMainElement, goToGroup } = useActiveGroup(sections);

  const create = useMutation({
    mutationFn: () =>
      api.entities.create({
        workspace,
        entity_type_id: entityTypeId,
        family_id: selectedFamily?.id ?? '',
        status,
        catalog_codes: catalogCodes,
        ...(chosenDefinition ? { variant_definition_id: chosenDefinition } : {}),
        values: initialValues(
          Object.values(edits).filter(
            edit => edit.catalog === '*' || catalogCodes.includes(edit.catalog)
          )
        )
      }),
    onSuccess: async entity => {
      await queryClient.invalidateQueries({ queryKey: ['entities', 'search'] });
      await navigate({
        to: '/$workspace/catalog/$entityTypeId/$entityId',
        params: { workspace, entityTypeId, entityId: entity.id }
      });
    },
    // Nothing was saved: the form stays as it is, with the rejected values marked
    onError: failure => {
      const byValue = fieldErrors(failure);
      setErrors(Object.keys(byValue).length > 0 ? byValue : { page: errorMessage(failure) });
    }
  });

  const failure = [families, attributes, groups, family].find(query => query.error)?.error;
  if (failure) return <p role="alert">{errorMessage(failure)}</p>;
  if (!entityType || !selectedFamily || !family.data || !activeLocale) return null;

  const rejected = Object.keys(errors).filter(key => key !== 'page').length;

  return (
    <div className={styles.screen}>
      <header className={styles.topbar}>
        <nav aria-label={t('catalog.breadcrumb')} className={styles.breadcrumb}>
          <Link to="/$workspace/catalog/$entityTypeId" params={{ workspace, entityTypeId }}>
            {entityType.label}
          </Link>
          <span>/</span>
          <span className={styles.current}>{t('catalog.newRecord')}</span>
        </nav>
      </header>

      <section className={styles.hero}>
        <div className={styles.heroTitles}>
          <h1 className={styles.title}>
            {t('catalog.new', { toLowerCase: entityType.label.toLowerCase() })}
          </h1>
          <div className={styles.meta}>
            <Select
              items={familyList.map(item => ({
                value: item.id,
                label: item.label
              }))}
              value={selectedFamily.id}
              onValueChange={value => {
                // The attributes depend on the family, so what was typed for others is dropped
                setEdits({});
                setErrors({});
                void navigate({
                  to: '/$workspace/catalog/$entityTypeId/new',
                  params: { workspace, entityTypeId },
                  search: { family: String(value) },
                  replace: true
                });
              }}
            >
              <SelectTrigger aria-label={t('common.family')} />
              <SelectContent>
                {familyList.map(item => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              items={entityStatuses.map(item => ({
                value: item,
                label: item.charAt(0).toUpperCase() + item.slice(1)
              }))}
              value={status}
              onValueChange={value => setStatus(value as EntityStatus)}
            >
              <SelectTrigger aria-label={t('common.status')} />
              <SelectContent>
                {entityStatuses.map(item => (
                  <SelectItem key={item} value={item}>
                    {item.charAt(0).toUpperCase() + item.slice(1)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {definitionList.length > 0 && (
              <Select
                items={[
                  { value: 'none', label: t('catalog.noVariants') },
                  ...definitionList.map(item => ({
                    value: item.id,
                    label: item.label
                  }))
                ]}
                value={chosenDefinition ?? 'none'}
                onValueChange={value => setDefinitionId(value === 'none' ? null : String(value))}
              >
                <SelectTrigger aria-label={t('common.variants')} />
                <SelectContent>
                  <SelectItem value="none">{t('catalog.noVariants')}</SelectItem>
                  {definitionList.map(item => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {pickable.length > 0 && (
              <Menu>
                <MenuTrigger render={<Button variant="outline" tone="neutral" size="sm" />}>
                  {catalogCodes.length === 0
                    ? t('catalog.noCatalogs')
                    : t('catalog.catalogsMoved', { count: catalogCodes.length })}
                  <ChevronDownIcon />
                </MenuTrigger>
                <MenuContent align="start">
                  {pickable.map(catalog => (
                    <MenuCheckboxItem
                      key={catalog.code}
                      checked={catalogCodes.includes(catalog.code)}
                      onCheckedChange={checked =>
                        setCatalogCodes(codes =>
                          checked
                            ? [...codes, catalog.code]
                            : codes.filter(code => code !== catalog.code)
                        )
                      }
                    >
                      {catalog.label}
                    </MenuCheckboxItem>
                  ))}
                </MenuContent>
              </Menu>
            )}
          </div>
        </div>
        <div className={styles.scope}>
          <ScopeTabs
            catalogs={inCatalogs}
            channels={channelList}
            scope={scope}
            onChange={setScope}
          />
          <Select
            items={localeList.map(item => ({
              value: item.code,
              label: item.label
            }))}
            value={activeLocale}
            onValueChange={value => setLocale(String(value))}
          >
            <SelectTrigger aria-label={t('common.locale')} />
            <SelectContent>
              {localeList.map(candidate => (
                <SelectItem key={candidate.code} value={candidate.code}>
                  {candidate.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </section>

      <div className={styles.body}>
        <GroupNav
          sections={sections}
          active={activeGroup}
          isFilled={attribute =>
            Object.values(edits).some(edit => edit.attribute.id === attribute.id)
          }
          onSelect={goToGroup}
        />
        <div ref={setMainElement} className={styles.main}>
          {sections.length === 0 && (
            <p className={styles.muted}>{t('catalog.thisFamilyHasNoAttributes')}</p>
          )}
          {sections.map(section => (
            <section key={section.id} id={groupElementId(section.id)} className={styles.section}>
              <h2 className={styles.sectionTitle}>{section.label}</h2>
              <div className={styles.fields}>
                {section.attributes.map(attribute => {
                  const cell = valueCell(attribute, activeLocale, scope);
                  const key = editKey(attribute.id, cell);
                  return (
                    <AttributeValueField
                      key={attribute.id}
                      attribute={attribute}
                      locale={activeLocale}
                      scope={scope}
                      resolved={undefined}
                      edit={edits[key]}
                      error={errors[key]}
                      disabled={create.isPending}
                      onChange={(draft, stored) => {
                        setErrors(({ [key]: _cleared, ...rest }) => rest);
                        setEdits(({ [key]: _previous, ...rest }) =>
                          sameDraft(draft, stored)
                            ? rest
                            : { ...rest, [key]: { attribute, ...cell, draft } }
                        );
                      }}
                      lock={ownershipLock(attribute)}
                      onDiscard={() => {
                        setErrors(({ [key]: _cleared, ...rest }) => rest);
                        setEdits(({ [key]: _previous, ...rest }) => rest);
                      }}
                    />
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>

      <div className={styles.saveBar}>
        {errors['page'] && <span role="alert">{errors['page']}</span>}
        {rejected > 0 && (
          <span role="alert" className={styles.saveError}>
            {t('catalog.valuesRejected', { count: rejected })}
          </span>
        )}
        <span className={styles.spacer} />
        <Button
          variant="ghost"
          tone="neutral"
          disabled={create.isPending}
          onClick={() =>
            void navigate({
              to: '/$workspace/catalog/$entityTypeId',
              params: { workspace, entityTypeId }
            })
          }
        >
          {t('common.cancel')}
        </Button>
        <Button
          disabled={create.isPending || (reach !== 'all' && catalogCodes.length === 0)}
          onClick={() => create.mutate()}
        >
          {create.isPending ? t('catalog.creating') : t('catalog.createRecord')}
        </Button>
      </div>
    </div>
  );
};

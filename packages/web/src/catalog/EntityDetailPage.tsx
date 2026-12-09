import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { type EntityStatus, entityStatuses } from '@hyllahq/api-types/entitiesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  Submenu,
  SubmenuTrigger
} from '@hyllahq/components/Menu';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import {
  WORKSPACE,
  attributeGroupsQuery,
  attributesQuery,
  errorMessage
} from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import {
  channelsQuery,
  effectiveFamilyQuery,
  entityTypesQuery,
  familiesQuery
} from '../entities/entityTypeQueries';
import { api } from '../lib/apiClient';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { localesQuery } from '../locales/localeQueries';
import { AttributeValueField } from './AttributeValueField';
import styles from './EntityDetailPage.module.css';
import { entityQuery, entityValuesQuery } from './entityDetailQueries';
import { groupAttributes } from './entityValueGroups';
import { GroupNav, groupElementId, useActiveGroup } from './GroupNav';
import { type ValueDraft, changeFromDraft, editKey, sameDraft, valueCell } from './valueDraft';

const ALL_CHANNELS = 'all';

const statusLabel = (status: string) => status.charAt(0).toUpperCase() + status.slice(1);

const statusHints: Record<EntityStatus, string> = {
  draft: 'Being edited, not ready for use',
  active: 'In use',
  archived: 'Kept, but no longer in use'
};

/** An unsaved edit, with the cell it belongs to so it survives a change of locale or channel. */
type PendingEdit = {
  attribute: Attribute;
  locale: string;
  channel: string;
  draft: ValueDraft;
  /** Kept even when equal to the stored value, as for an override of an inherited value */
  force: boolean;
};

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([candidate]) => candidate !== key));

/** The record's name: its first text value, key attributes first. */
const recordTitle = (
  attributes: Attribute[],
  values: Map<string, { value: unknown }>,
  fallback: string
) => {
  const candidates = [...attributes]
    .filter(attribute => attribute.type === 'text')
    .sort((a, b) => Number(b.key_attribute) - Number(a.key_attribute));
  for (const attribute of candidates) {
    const value = values.get(attribute.id)?.value;
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return fallback;
};

/** One record: its values by attribute group, for a chosen locale and channel. */
export const EntityDetailPage = ({
  entityTypeId,
  entityId
}: {
  entityTypeId: string;
  entityId: string;
}) => {
  const entity = useQuery(entityQuery(entityId));
  const entityTypes = useQuery(entityTypesQuery);
  const families = useQuery(familiesQuery(entityTypeId));
  const locales = useQuery(localesQuery);
  const channels = useQuery(channelsQuery);
  const attributes = useQuery(attributesQuery);
  const groups = useQuery(attributeGroupsQuery);
  const family = useQuery({
    ...effectiveFamilyQuery(entity.data?.family_id ?? ''),
    enabled: entity.data !== undefined
  });

  const [channel, setChannel] = useState(ALL_CHANNELS);
  const [locale, setLocale] = useState<string | null>(null);

  const channelList = channels.data ?? [];
  const selectedChannel = channelList.find(candidate => candidate.code === channel);
  const localeList = useMemo(() => {
    const all = locales.data ?? [];
    return selectedChannel && selectedChannel.locale_codes.length > 0
      ? all.filter(candidate => selectedChannel.locale_codes.includes(candidate.code))
      : all;
  }, [locales.data, selectedChannel]);

  // Keep the locale to one the channel offers
  useEffect(() => {
    if (!localeList.some(candidate => candidate.code === locale)) {
      setLocale(localeList[0]?.code ?? null);
    }
  }, [localeList, locale]);

  // Values that are not scoped by channel are stored under '*', which is what 'all' stands for
  const channelCode = channel === ALL_CHANNELS ? '*' : channel;
  const values = useQuery({
    ...entityValuesQuery(entityId, locale ?? '', channelCode),
    enabled: locale !== null
  });

  const queryClient = useQueryClient();
  const [pending, setPending] = useState<Record<string, PendingEdit>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const pendingCount = Object.keys(pending).length;

  const save = useMutation({
    // One at a time: each write is a change set of the same record
    mutationFn: async () => {
      const failed: Record<string, string> = {};
      for (const [key, edit] of Object.entries(pending)) {
        const change = changeFromDraft(edit.attribute, edit.draft);
        const address = {
          workspace: WORKSPACE,
          id: entityId,
          attribute_id: edit.attribute.id,
          locale: edit.locale,
          channel: edit.channel
        };
        try {
          if (change.action === 'clear') await api.values.remove(address);
          else await api.values.set({ ...address, value: change.value });
        } catch (failure) {
          failed[key] = errorMessage(failure);
        }
      }
      return failed;
    },
    onSuccess: async failed => {
      // What was saved is no longer pending; what was rejected stays, with its message
      setPending(current =>
        Object.fromEntries(Object.entries(current).filter(([key]) => key in failed))
      );
      setErrors(failed);
      await queryClient.invalidateQueries({ queryKey: ['values', WORKSPACE, entityId] });
      await queryClient.invalidateQueries({ queryKey: ['entities', 'search'] });
    },
    onError: failure => setErrors({ page: errorMessage(failure) })
  });

  const navigate = useNavigate();
  const canEdit = useCan('data.edit');
  const [dialog, setDialog] = useState<'delete' | null>(null);
  const [nextFamily, setNextFamily] = useState<string | null>(null);

  const refreshEntity = async () => {
    await queryClient.invalidateQueries({ queryKey: ['entities'] });
    await queryClient.invalidateQueries({ queryKey: ['values', WORKSPACE, entityId] });
    await queryClient.invalidateQueries({ queryKey: ['requirements', 'effective'] });
  };

  const changeStatus = useMutation({
    mutationFn: (status: EntityStatus) =>
      api.entities.update({ workspace: WORKSPACE, id: entityId, status }),
    onSuccess: refreshEntity,
    onError: failure => setErrors({ page: errorMessage(failure) })
  });

  const changeFamily = useMutation({
    mutationFn: (familyId: string) =>
      api.entities.update({ workspace: WORKSPACE, id: entityId, family_id: familyId }),
    onSuccess: async () => {
      // The attributes depend on the family, so unsaved edits are dropped
      setPending({});
      setErrors({});
      setNextFamily(null);
      await refreshEntity();
    }
  });

  const remove = useMutation({
    mutationFn: () => api.entities.delete({ workspace: WORKSPACE, id: entityId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['entities', 'search'] });
      setDialog(null);
      await navigate({ to: '/catalog/$entityTypeId', params: { entityTypeId } });
    }
  });

  const sections = useMemo(
    () =>
      groupAttributes(family.data?.attribute_ids ?? [], attributes.data ?? [], groups.data ?? []),
    [family.data, attributes.data, groups.data]
  );
  const { activeGroup, setMainElement, goToGroup } = useActiveGroup(sections);

  const byAttribute = useMemo(
    () => new Map((values.data ?? []).map(value => [value.attribute_id, value])),
    [values.data]
  );

  const entityType = entityTypes.data?.find(type => type.id === entityTypeId);
  const failure = [entity, family, values, attributes, groups].find(query => query.error)?.error;

  if (failure) return <p role="alert">{errorMessage(failure)}</p>;
  if (!entity.data || !family.data || !locale) return null;

  const familyLabel = families.data?.find(item => item.id === entity.data.family_id)?.label;
  const title = recordTitle(attributes.data ?? [], byAttribute, entity.data.id);

  return (
    <div className={styles.screen}>
      <header className={styles.topbar}>
        <Link
          to="/catalog/$entityTypeId"
          params={{ entityTypeId }}
          className={styles.back}
          aria-label="Back to the list"
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
        </Link>
        <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
          <Link to="/catalog/$entityTypeId" params={{ entityTypeId }}>
            {entityType?.label ?? 'Records'}
          </Link>
          <span>/</span>
          {familyLabel && (
            <>
              <span>{familyLabel}</span>
              <span>/</span>
            </>
          )}
          <span className={styles.current}>{title}</span>
        </nav>
        <span className={styles.spacer} />
        {canEdit && (
          <>
            <span className={styles.saveState}>
              {pendingCount === 0
                ? 'No unsaved changes'
                : pendingCount === 1
                  ? '1 unsaved change'
                  : `${pendingCount} unsaved changes`}
            </span>
            {errors['page'] && (
              <span role="alert" className={styles.saveError}>
                {errors['page']}
              </span>
            )}
            {Object.keys(errors).some(key => key !== 'page') && (
              <span role="alert" className={styles.saveError}>
                Some values were rejected
              </span>
            )}
            <Button
              variant="ghost"
              tone="neutral"
              disabled={pendingCount === 0 || save.isPending}
              onClick={() => {
                setPending({});
                setErrors({});
              }}
            >
              Discard
            </Button>
            <Button disabled={pendingCount === 0 || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? 'Saving…' : 'Save'}
            </Button>
            <Menu>
              <MenuTrigger
                render={<Button variant="outline" tone="neutral" aria-label="More actions" />}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <circle cx="5" cy="12" r="1.6" />
                  <circle cx="12" cy="12" r="1.6" />
                  <circle cx="19" cy="12" r="1.6" />
                </svg>
              </MenuTrigger>
              <MenuContent align="end">
                <MenuGroup>
                  <MenuGroupLabel>Status</MenuGroupLabel>
                  <MenuRadioGroup
                    value={entity.data.status}
                    onValueChange={value => changeStatus.mutate(value as EntityStatus)}
                  >
                    {entityStatuses.map(item => (
                      <MenuRadioItem key={item} value={item} disabled={changeStatus.isPending}>
                        {statusLabel(item)} <span className={styles.hint}>{statusHints[item]}</span>
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuGroup>
                <MenuSeparator />
                <Submenu>
                  <SubmenuTrigger disabled={entity.data.variant_definition_id !== null}>
                    Change family…
                  </SubmenuTrigger>
                  <MenuContent side="right">
                    <MenuRadioGroup
                      value={entity.data.family_id}
                      onValueChange={value => {
                        if (String(value) !== entity.data.family_id) {
                          changeFamily.reset();
                          setNextFamily(String(value));
                        }
                      }}
                    >
                      {(families.data ?? []).map(item => (
                        <MenuRadioItem key={item.id} value={item.id}>
                          {item.label}
                        </MenuRadioItem>
                      ))}
                    </MenuRadioGroup>
                  </MenuContent>
                </Submenu>
                <MenuSeparator />
                <MenuItem
                  tone="danger"
                  onClick={() => {
                    remove.reset();
                    setDialog('delete');
                  }}
                >
                  Delete record…
                </MenuItem>
              </MenuContent>
            </Menu>
          </>
        )}
      </header>

      <section className={styles.hero}>
        <div className={styles.heroTitles}>
          <h1 className={styles.title}>{title}</h1>
          <div className={styles.meta}>
            <span className={styles.mono}>{entity.data.id}</span>
            {familyLabel && <span>· Family: {familyLabel}</span>}
            <span className={styles.chip}>
              <span className={styles.dot} data-status={entity.data.status} aria-hidden="true" />
              {statusLabel(entity.data.status)}
            </span>
          </div>
        </div>
        <div className={styles.scope}>
          <fieldset aria-label="Channel" className={styles.tabs}>
            {[{ code: ALL_CHANNELS, label: 'No channel' }, ...channelList].map(candidate => (
              <button
                key={candidate.code}
                type="button"
                aria-pressed={channel === candidate.code}
                className={styles.tab}
                onClick={() => setChannel(candidate.code)}
              >
                {candidate.label}
              </button>
            ))}
          </fieldset>
          <Select
            items={localeList.map(item => ({ value: item.code, label: item.label }))}
            value={locale}
            onValueChange={value => setLocale(String(value))}
          >
            <SelectTrigger aria-label="Locale" />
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
          isFilled={attribute => byAttribute.has(attribute.id)}
          onSelect={goToGroup}
        />
        <div ref={setMainElement} className={styles.main}>
          {sections.length === 0 && <p className={styles.muted}>This family has no attributes.</p>}
          {sections.map(section => (
            <section key={section.id} id={groupElementId(section.id)} className={styles.section}>
              <h2 className={styles.sectionTitle}>{section.label}</h2>
              <div className={styles.fields}>
                {section.attributes.map(attribute => {
                  const resolved = byAttribute.get(attribute.id);
                  const cell = valueCell(attribute, locale, channelCode);
                  const key = editKey(attribute.id, cell.locale, cell.channel);
                  return (
                    <AttributeValueField
                      key={attribute.id}
                      attribute={attribute}
                      locale={locale}
                      channel={channelCode}
                      resolved={resolved}
                      edit={pending[key]}
                      error={errors[key]}
                      disabled={save.isPending}
                      onChange={(draft, stored) => {
                        setErrors(current => without(current, key));
                        setPending(current =>
                          !current[key]?.force && sameDraft(draft, stored)
                            ? without(current, key)
                            : {
                                ...current,
                                [key]: {
                                  attribute,
                                  ...cell,
                                  draft,
                                  force: current[key]?.force ?? false
                                }
                              }
                        );
                      }}
                      onOverride={stored =>
                        setPending(current => ({
                          ...current,
                          [key]: { attribute, ...cell, draft: stored, force: true }
                        }))
                      }
                      onDiscard={() => {
                        setErrors(current => without(current, key));
                        setPending(current => without(current, key));
                      }}
                    />
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
      <ConfirmDialog
        open={nextFamily !== null}
        title="Change the family?"
        description={`Values for attributes outside the new family are kept but hidden, and come back if the family is changed back.${pendingCount > 0 ? ' Unsaved changes are discarded.' : ''}`}
        error={changeFamily.error ? errorMessage(changeFamily.error) : undefined}
        pending={changeFamily.isPending}
        confirmLabel="Change family"
        onConfirm={() => nextFamily && changeFamily.mutate(nextFamily)}
        onClose={() => setNextFamily(null)}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        title={`Delete ${title}?`}
        description="The record is deleted with its values, identifiers, category links and relations."
        error={remove.error ? errorMessage(remove.error) : undefined}
        pending={remove.isPending}
        confirmLabel="Delete"
        onConfirm={() => remove.mutate()}
        onClose={() => setDialog(null)}
      />
    </div>
  );
};

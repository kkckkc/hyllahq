import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import {
  WORKSPACE,
  attributeGroupsQuery,
  attributesQuery,
  errorMessage
} from '../attributes/attributeQueries';
import {
  channelsQuery,
  effectiveFamilyQuery,
  entityTypesQuery,
  familiesQuery
} from '../entities/entityTypeQueries';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { AttributeValueField } from './AttributeValueField';
import styles from './EntityDetailPage.module.css';
import { entityQuery, entityValuesQuery } from './entityDetailQueries';
import { groupAttributes } from './entityValueGroups';
import { type ValueDraft, changeFromDraft, sameDraft, valueCell } from './valueDraft';

const ALL_CHANNELS = 'all';
const GROUP_PREFIX = 'group-';

/** An unsaved edit, with the cell it belongs to so it survives a change of locale or channel. */
type PendingEdit = {
  attribute: Attribute;
  locale: string;
  channel: string;
  draft: ValueDraft;
  /** Kept even when equal to the stored value, as for an override of an inherited value */
  force: boolean;
};

const editKey = (attributeId: string, locale: string, channel: string) =>
  `${attributeId}:${locale}:${channel}`;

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

  const sections = useMemo(
    () =>
      groupAttributes(family.data?.attribute_ids ?? [], attributes.data ?? [], groups.data ?? []),
    [family.data, attributes.data, groups.data]
  );
  // The group nearest the top of the page is the current one
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [mainElement, setMainElement] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (sections.length === 0 || !mainElement) return;
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          const id = entry.target.id.replace(GROUP_PREFIX, '');
          if (entry.isIntersecting) visible.add(id);
          else visible.delete(id);
        }
        const first = sections.find(section => visible.has(section.id));
        if (first) setActiveGroup(first.id);
      },
      { root: mainElement, rootMargin: '0px 0px -65% 0px' }
    );
    for (const section of sections) {
      const element = document.getElementById(`${GROUP_PREFIX}${section.id}`);
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, [sections, mainElement]);

  const goToGroup = (id: string) => {
    setActiveGroup(id);
    document
      .getElementById(`${GROUP_PREFIX}${id}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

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
  const filled = (section: { attributes: Attribute[] }) =>
    section.attributes.filter(attribute => byAttribute.has(attribute.id)).length;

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
      </header>

      <section className={styles.hero}>
        <div className={styles.heroTitles}>
          <h1 className={styles.title}>{title}</h1>
          <div className={styles.meta}>
            <span className={styles.mono}>{entity.data.id}</span>
            {familyLabel && <span>· Family: {familyLabel}</span>}
            <span className={styles.chip}>
              <span className={styles.dot} data-status={entity.data.status} aria-hidden="true" />
              {entity.data.status}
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
          <Select value={locale} onValueChange={value => setLocale(String(value))}>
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
        <nav aria-label="Attribute groups" className={styles.groups}>
          <span className={styles.eyebrow}>Attribute groups</span>
          {sections.map(section => {
            const done = filled(section);
            return (
              <button
                key={section.id}
                type="button"
                className={styles.group}
                aria-current={(activeGroup ?? sections[0]?.id) === section.id ? 'true' : undefined}
                onClick={() => goToGroup(section.id)}
              >
                <span>{section.label}</span>
                <span className={styles.count} data-complete={done === section.attributes.length}>
                  {done} / {section.attributes.length}
                </span>
              </button>
            );
          })}
        </nav>
        <div ref={setMainElement} className={styles.main}>
          {sections.length === 0 && <p className={styles.muted}>This family has no attributes.</p>}
          {sections.map(section => (
            <section
              key={section.id}
              id={`${GROUP_PREFIX}${section.id}`}
              className={styles.section}
            >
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
      {(pendingCount > 0 || errors['page']) && (
        <div className={styles.saveBar}>
          <span>{pendingCount === 1 ? '1 unsaved change' : `${pendingCount} unsaved changes`}</span>
          {errors['page'] && <span role="alert">{errors['page']}</span>}
          {Object.keys(errors).some(key => key !== 'page') && (
            <span role="alert" className={styles.saveError}>
              Some values were rejected
            </span>
          )}
          <span className={styles.spacer} />
          <Button
            variant="ghost"
            tone="neutral"
            disabled={save.isPending}
            onClick={() => {
              setPending({});
              setErrors({});
            }}
          >
            Discard all
          </Button>
          <Button disabled={pendingCount === 0 || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      )}
    </div>
  );
};

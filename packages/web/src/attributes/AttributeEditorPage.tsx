import type {
  Attribute,
  AttributeGroup,
  AttributeMigrationReport,
  AttributeType
} from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { Switch } from '@hyllahq/components/Switch';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { api } from '../lib/apiClient';
import styles from './AttributeEditorPage.module.css';
import {
  codeFromLabel,
  configFrom,
  createPayload,
  type Draft,
  draftFrom,
  draftPolicy,
  emptyDraft,
  typeLabels,
  withPrimaryGroup
} from './attributeDraft';
import { attributeGroupsQuery, attributesQuery, errorMessage } from './attributeQueries';
import { TypeSettings } from './AttributeTypeSettings';
import { AttributeSources } from './AttributeSources';
import { isUiEditable, ownerOf } from '@hyllahq/api-types/attributeOwnership';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const NO_GROUP = '__none__';

const typeHints: Record<AttributeType, string> = {
  text: 'One line',
  rich_text: 'Paragraphs, lists',
  number: 'Plain number',
  measurement: 'Number with unit',
  select: 'One of a list of options',
  multi_select: 'Several options',
  boolean: 'Yes / No',
  date: 'Calendar date',
  price: 'Amount and currency',
  asset_reference: 'Image, video or file',
  table: 'Rows of columns',
  entity_reference: 'Points at records'
};

const types = Object.keys(typeLabels) as AttributeType[];

const hasSettings = (type: AttributeType) =>
  type !== 'rich_text' && type !== 'boolean' && type !== 'date' && type !== 'asset_reference';

/** What the field looks like to an editor, as sample text and an optional unit or marker. */
const sampleOf = (draft: Draft): [string, string] => {
  switch (draft.type) {
    case 'text':
      return ['Recycled polyamide shell', ''];
    case 'rich_text':
      return ['Lightweight synthetic fill that stays warm when wet…', ''];
    case 'number':
      return [(133).toFixed(draft.decimals), ''];
    case 'measurement':
      return ['133', draft.unit];
    case 'select':
      return [draft.options.find(option => !option.retired)?.label || 'Choose an option', '▾'];
    case 'multi_select':
      return [
        draft.options
          .filter(option => !option.retired)
          .slice(0, 2)
          .map(option => option.label)
          .join(', ') || 'Choose options',
        '▾'
      ];
    case 'boolean':
      return ['Yes', ''];
    case 'date':
      return ['2026-09-01', ''];
    case 'price':
      return ['129.00', draft.currencies.split(/[\s,]+/)[0]?.toUpperCase() || 'EUR'];
    case 'asset_reference':
      return ['insulation_diagram.png', ''];
    case 'table':
      return [`${draft.columns.length} columns`, ''];
    case 'entity_reference':
      return ['Fjäll Hood Liner', ''];
  }
};

const Editor = ({
  attribute,
  groups,
  defaultGroupId
}: {
  attribute: Attribute | null;
  groups: AttributeGroup[];
  defaultGroupId: string | undefined;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const editing = attribute !== null;
  const [draft, setDraft] = useState<Draft>(() =>
    attribute
      ? draftFrom(attribute)
      : { ...emptyDraft(), groupIds: defaultGroupId ? [defaultGroupId] : [] }
  );
  const [codeEdited, setCodeEdited] = useState(editing);
  // A change of the locale or channel settings of an attribute with values is previewed first
  const [preview, setPreview] = useState<{ draft: Draft; report: AttributeMigrationReport } | null>(
    null
  );
  const migration = preview?.draft === draft ? preview.report : null;

  const change = (changes: Partial<Draft>) => {
    setDraft(current => ({ ...current, ...changes }));
  };

  const leave = () =>
    navigate(
      defaultGroupId
        ? {
            to: '/$workspace/attributes/$groupId',
            params: { workspace, groupId: defaultGroupId }
          }
        : { to: '/$workspace/attributes', params: { workspace } }
    );

  const save = useMutation({
    mutationFn: async (confirmed: AttributeMigrationReport | null) => {
      if (!attribute) {
        await api.attributes.create({ workspace, ...createPayload(draft) });
        return 'saved' as const;
      }

      const target = {
        workspace,
        id: attribute.id,
        localizable: draft.localizable,
        scopable: draft.scopable
      };
      if (
        !confirmed &&
        (draft.localizable !== attribute.localizable || draft.scopable !== attribute.scopable)
      ) {
        const report = await api.attributes.previewMigration(target);
        const blocked = report.problems.find(problem => problem.kind === 'blocked');
        if (blocked) throw new Error(blocked.message);
        if (report.value_count > 0) {
          setPreview({ draft, report });
          return 'review' as const;
        }
      }

      await api.attributes.update({
        ...target,
        label: draft.label,
        description: draft.description,
        group_ids: draft.groupIds,
        key_attribute: draft.keyAttribute,
        overridable: draft.overridable,
        sources: draft.sources,
        archived: draft.archived,
        config: configFrom(draft),
        migration: confirmed
          ? {
              discard_incompatible: confirmed.problems.some(
                problem => problem.kind === 'misplaced_value'
              )
            }
          : undefined
      });
      return 'saved' as const;
    },
    onError: () => setPreview(null),
    onSuccess: async result => {
      if (result === 'review') return;
      await queryClient.invalidateQueries({ queryKey: ['attributes'] });
      await queryClient.invalidateQueries({ queryKey: ['audit'] });
      await leave();
    }
  });

  const [sample, unit] = sampleOf(draft);
  const policy = draftPolicy(draft, groups);
  const badges = [
    ...(draft.localizable ? ['per language'] : []),
    ...(draft.scopable ? ['per channel'] : []),
    ...(draft.keyAttribute ? ['key'] : []),
    ...(isUiEditable(policy.sources) ? [] : [`owned by ${ownerOf(policy.sources)}`])
  ];
  const groupLabel = groups.find(group => group.id === draft.groupIds[0])?.label;
  const label = draft.label.trim() === '' ? 'Untitled attribute' : draft.label;

  return (
    <form
      className={styles.page}
      onSubmit={event => {
        event.preventDefault();
        save.mutate(migration);
      }}
    >
      <header className={styles.head}>
        <div className={styles.eyebrow}>
          <Link to="/$workspace/attributes" params={{ workspace }}>
            Attributes
          </Link>{' '}
          / {editing ? attribute.label : 'New'}
        </div>
        <h1 className={styles.title}>{editing ? `Edit ${attribute.label}` : 'New attribute'}</h1>
        <p className={styles.subtitle}>
          An attribute is defined once and used by any number of families.{' '}
          {editing
            ? 'The code and type are permanent.'
            : 'The code and type cannot be changed afterwards.'}
        </p>
      </header>

      <div className={styles.body}>
        <section aria-label="Definition" className={styles.definition}>
          <div className={styles.identity}>
            <div className={styles.group}>
              <span className={styles.heading}>Label</span>
              <Input
                aria-label="Label"
                required
                value={draft.label}
                onChange={event =>
                  change({
                    label: event.target.value,
                    ...(codeEdited ? {} : { code: codeFromLabel(event.target.value) })
                  })
                }
              />
            </div>
            <div className={styles.group}>
              <span className={styles.heading}>Code</span>
              <Input
                aria-label="Code"
                required
                readOnly={editing}
                pattern="[a-z][a-z0-9_]*"
                maxLength={64}
                value={draft.code}
                onChange={event => {
                  setCodeEdited(true);
                  change({ code: event.target.value });
                }}
              />
            </div>
            <div className={styles.group}>
              <span className={styles.heading}>Group</span>
              <Select
                value={draft.groupIds[0] ?? NO_GROUP}
                items={[
                  { value: NO_GROUP, label: 'No group' },
                  ...groups.map(group => ({
                    value: group.id,
                    label: group.label
                  }))
                ]}
                onValueChange={value =>
                  change({
                    groupIds: withPrimaryGroup(draft.groupIds, value === NO_GROUP ? null : value)
                  })
                }
              >
                <SelectTrigger aria-label="Group" />
                <SelectContent>
                  <SelectItem value={NO_GROUP}>No group</SelectItem>
                  {groups.map(group => (
                    <SelectItem key={group.id} value={group.id}>
                      {group.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className={styles.group}>
            <span className={styles.heading}>
              Description <span className={styles.hint}>· optional</span>
            </span>
            <Input
              aria-label="Description"
              value={draft.description}
              onChange={event => change({ description: event.target.value })}
            />
          </div>

          <div className={styles.group}>
            <span className={styles.heading}>Type</span>
            <div role="radiogroup" aria-label="Type" className={styles.types}>
              {types.map(type => (
                // biome-ignore lint/a11y/useSemanticElements: a card that acts as a radio button
                <button
                  key={type}
                  type="button"
                  role="radio"
                  aria-checked={draft.type === type}
                  disabled={editing}
                  className={styles.type}
                  onClick={() => change({ type })}
                >
                  <span className={styles.typeName}>{typeLabels[type]}</span>
                  <span className={styles.hint}>{typeHints[type]}</span>
                </button>
              ))}
            </div>
          </div>

          <div className={styles.card}>
            <span className={styles.cardTitle}>{typeLabels[draft.type]} settings</span>
            {hasSettings(draft.type) ? (
              <TypeSettings draft={draft} editing={editing} change={change} />
            ) : (
              <span className={styles.hint}>No extra settings for this type.</span>
            )}
          </div>

          <div className={styles.options}>
            <div className={styles.switches}>
              <span className={styles.heading}>Varies by</span>
              <div className={styles.switchRow}>
                <Switch
                  size="sm"
                  checked={draft.localizable}
                  onCheckedChange={localizable => change({ localizable })}
                >
                  Language{' '}
                  <span className={styles.hint}>· one value per locale, with fallback</span>
                </Switch>
              </div>
              <div className={styles.switchRow}>
                <Switch
                  size="sm"
                  checked={draft.scopable}
                  onCheckedChange={scopable => change({ scopable })}
                >
                  Channel <span className={styles.hint}>· e.g. a shorter Google title</span>
                </Switch>
              </div>
            </div>
            <div className={styles.switches}>
              <span className={styles.heading}>Behaviour</span>
              <Switch
                size="sm"
                checked={draft.keyAttribute}
                onCheckedChange={keyAttribute => change({ keyAttribute })}
              >
                Key attribute <span className={styles.hint}>· a column in the record list</span>
              </Switch>
              <Switch
                size="sm"
                checked={draft.overridable}
                onCheckedChange={overridable => change({ overridable })}
              >
                Overridable <span className={styles.hint}>· a variant can set its own value</span>
              </Switch>
              {editing && (
                <Switch
                  size="sm"
                  checked={draft.archived}
                  onCheckedChange={archived => change({ archived })}
                >
                  Archived
                </Switch>
              )}
            </div>
          </div>

          <div className={styles.group}>
            <span className={styles.heading}>
              Sources{' '}
              <span className={styles.hint}>
                · who may write it, highest precedence first; the first owns it
              </span>
            </span>
            <Switch
              size="sm"
              checked={draft.sources !== null}
              onCheckedChange={own => change({ sources: own ? [...policy.sources] : null })}
            >
              Its own precedence{' '}
              <span className={styles.hint}>· otherwise its group's, or the default</span>
            </Switch>
            {draft.sources === null ? (
              <>
                <span className={styles.hint}>{policy.origin}:</span>
                <AttributeSources sources={[...policy.sources]} />
              </>
            ) : (
              <AttributeSources sources={draft.sources} onChange={sources => change({ sources })} />
            )}
            {policy.overlap.length > 0 && (
              <p className={styles.error} role="alert">
                The groups {policy.overlap.join(', ')} each set a precedence. Give the attribute its
                own, or keep it in only one of them.
              </p>
            )}
            {!isUiEditable(policy.sources) && (
              <span className={styles.hint}>
                Owned by {ownerOf(policy.sources)}, so it is read-only in the record editor.
              </span>
            )}
          </div>
        </section>

        <aside aria-label="Preview" className={styles.preview}>
          <div className={styles.eyebrow}>Preview · in the record editor</div>
          <div className={styles.previewBox}>
            <span className={styles.previewLabel}>
              {label}
              {badges.map(badge => (
                <span key={badge} className={styles.badge}>
                  {badge}
                </span>
              ))}
            </span>
            <div className={styles.sample}>
              <span>{sample}</span>
              <span className={styles.muted}>{unit}</span>
            </div>
          </div>
          <span className={styles.hint}>
            {groupLabel ? `Shown in the ${groupLabel} group.` : 'Not in a group.'}
          </span>
        </aside>
      </div>

      <footer className={styles.footer}>
        <div className={styles.summary}>
          {migration ? (
            <div className={styles.review} role="status">
              <strong>
                {migration.value_count} stored{' '}
                {migration.value_count === 1 ? 'value is' : 'values are'} affected
              </strong>
              {migration.problems.length > 0 ? (
                <p>
                  {migration.problems.length} will be removed because they are set for a locale or
                  channel the attribute will no longer have. The change is recorded in the audit
                  log. Review it, then save again to apply it.
                </p>
              ) : (
                <p>All stored values are kept. Save again to apply the change.</p>
              )}
            </div>
          ) : (
            `${typeLabels[draft.type]}${groupLabel ? ` · in ${groupLabel}` : ''}`
          )}
          {save.error && (
            <p className={styles.error} role="alert">
              {errorMessage(save.error)}
            </p>
          )}
        </div>
        <Button type="button" variant="ghost" tone="neutral" onClick={() => leave()}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {migration ? 'Apply migration' : editing ? 'Save' : 'Create attribute'}
        </Button>
      </footer>
    </form>
  );
};

/** Creates an attribute, or edits the one with `attributeId`. */
export const AttributeEditorPage = ({
  attributeId,
  defaultGroupId
}: {
  attributeId?: string | undefined;
  defaultGroupId?: string | undefined;
}) => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const groups = useQuery(attributeGroupsQuery(workspace));
  const failure = attributes.error ?? groups.error;
  const attribute =
    attributeId === undefined
      ? null
      : (attributes.data?.find(candidate => candidate.id === attributeId) ?? null);

  if (failure) {
    return (
      <p className={styles.message} role="alert">
        {errorMessage(failure)}
      </p>
    );
  }
  if (!attributes.data || !groups.data) return null;
  if (attributeId !== undefined && !attribute) {
    return (
      <p className={styles.message}>
        This attribute does not exist.{' '}
        <Link to="/$workspace/attributes" params={{ workspace }}>
          Back to attributes
        </Link>
      </p>
    );
  }
  return (
    <Editor
      // A fresh form for each attribute
      key={attributeId ?? 'new'}
      attribute={attribute}
      groups={groups.data}
      defaultGroupId={defaultGroupId}
    />
  );
};

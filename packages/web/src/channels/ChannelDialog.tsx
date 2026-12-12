import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import type { CategoryTree } from '@hyllahq/api-types/categoriesContract';
import {
  CHANNEL_TREE_ROLES,
  type Channel,
  type ChannelTreeRole
} from '@hyllahq/api-types/channelsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import {
  cleanMappings,
  eligibleTrees,
  mappingProblem,
  nextTreeLink,
  parseCurrencies,
  parseSyndicationLevel,
  TREE_ROLE_LABELS
} from './channelDraft';
import styles from './ChannelsPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** Creates a channel, or changes the name, locales and syndicated level of an existing one. */
export const ChannelDialog = ({
  channel,
  locales,
  catalogs,
  trees,
  onClose
}: {
  /** Null to create a new channel */
  channel: Channel | null;
  locales: Locale[];
  catalogs: Catalog[];
  trees: CategoryTree[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(channel?.label ?? '');
  const [selected, setSelected] = useState<string[]>(channel?.locale_codes ?? []);
  const [catalogCode, setCatalogCode] = useState(channel?.catalog_code ?? '');
  // Rows get an id so that React can tell them apart while they are edited
  const [rows, setRows] = useState(() =>
    (channel?.category_trees ?? []).map(link => ({
      ...link,
      id: crypto.randomUUID()
    }))
  );
  const links = rows.map(({ tree_code, role }) => ({ tree_code, role }));
  const [levelText, setLevelText] = useState(String(channel?.syndication_level ?? ''));
  const [currencyText, setCurrencyText] = useState((channel?.currency_codes ?? []).join(', '));
  const [mappingRows, setMappingRows] = useState(() =>
    (channel?.attribute_mappings ?? []).map(mapping => ({
      ...mapping,
      id: crypto.randomUUID()
    }))
  );
  const attributes = useQuery(attributesQuery(workspace));
  const [error, setError] = useState<unknown>(null);
  const { code, setCode, locked } = useCodeDraft(label, channel?.code);
  const levelResult = parseSyndicationLevel(levelText);
  const level = levelResult.level;
  const currencies = parseCurrencies(currencyText);
  const mappings = cleanMappings(mappingRows);
  const problem = levelResult.problem ?? currencies.problem ?? mappingProblem(mappingRows);
  const attributeChoices = (attributes.data ?? []).filter(
    attribute => !attribute.archived || mappings.some(m => m.attribute_id === attribute.id)
  );
  const changeMapping = (id: string, change: Partial<(typeof mappingRows)[number]>) =>
    setMappingRows(mappingRows.map(row => (row.id === id ? { ...row, ...change } : row)));
  const available = eligibleTrees(trees, catalogCode === '' ? null : catalogCode);
  const nextLink = nextTreeLink(
    links,
    available.map(tree => tree.code)
  );
  const changeRow = (id: string, change: Partial<(typeof links)[number]>) =>
    setRows(rows.map(row => (row.id === id ? { ...row, ...change } : row)));

  const save = useMutation({
    mutationFn: async () => {
      if (channel) {
        await api.channels.update({
          workspace,
          channel: channel.code,
          label,
          catalog_code: catalogCode === '' ? null : catalogCode,
          locale_codes: selected,
          category_trees: links,
          syndication_level: level,
          currency_codes: currencies.codes,
          attribute_mappings: mappings
        });
        return;
      }
      await api.channels.create({
        workspace,
        code,
        label,
        catalog_code: catalogCode === '' ? null : catalogCode,
        locale_codes: selected,
        category_trees: links,
        syndication_level: level,
        currency_codes: currencies.codes,
        attribute_mappings: mappings
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['channels'] });
      onClose();
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{channel ? channel.label : 'New channel'}</DialogTitle>
          <DialogDescription>
            A channel is a place the catalogue is published to, such as a web shop or a print
            catalogue, with its own locales, currencies, field names and view of the variants.
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>Name</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            <CodeField code={code} locked={locked} onChange={setCode} />
            {catalogs.length > 0 && (
              <Field>
                <FieldLabel>Catalog</FieldLabel>
                <select
                  className={styles.select}
                  value={catalogCode}
                  onChange={event => setCatalogCode(event.target.value)}
                >
                  <option value="">None, publishes the whole workspace</option>
                  {catalogs.map(catalog => (
                    <option key={catalog.code} value={catalog.code}>
                      {catalog.label} ({catalog.code})
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Fieldset>
              <FieldsetLegend>Locales</FieldsetLegend>
              <div className={styles.checks}>
                {locales.length === 0 && <span className={styles.muted}>Add locales first</span>}
                {locales
                  .filter(locale => locale.enabled || selected.includes(locale.code))
                  .map(locale => (
                    <label key={locale.code} className={styles.inline}>
                      <input
                        type="checkbox"
                        checked={selected.includes(locale.code)}
                        onChange={event =>
                          setSelected(
                            event.target.checked
                              ? [...selected, locale.code]
                              : selected.filter(code => code !== locale.code)
                          )
                        }
                      />
                      {locale.label}
                    </label>
                  ))}
              </div>
            </Fieldset>
            <Fieldset>
              <FieldsetLegend>Category trees</FieldsetLegend>
              <div className={styles.links}>
                {rows.length === 0 && <span className={styles.muted}>No category trees</span>}
                {rows.map(link => (
                  <div key={link.id} className={styles.link}>
                    <select
                      aria-label="Category tree"
                      className={styles.select}
                      value={link.tree_code}
                      onChange={event => changeRow(link.id, { tree_code: event.target.value })}
                    >
                      {[
                        ...available,
                        ...trees.filter(
                          tree => tree.code === link.tree_code && !available.includes(tree)
                        )
                      ].map(tree => (
                        <option key={tree.code} value={tree.code}>
                          {tree.label}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Role"
                      className={styles.select}
                      value={link.role}
                      onChange={event =>
                        changeRow(link.id, {
                          role: event.target.value as ChannelTreeRole
                        })
                      }
                    >
                      {CHANNEL_TREE_ROLES.map(role => (
                        <option key={role} value={role}>
                          {TREE_ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      onClick={() => setRows(rows.filter(row => row.id !== link.id))}
                    >
                      Remove
                    </Button>
                  </div>
                ))}
                <div>
                  <Button
                    type="button"
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    disabled={nextLink === null}
                    onClick={() =>
                      nextLink && setRows([...rows, { ...nextLink, id: crypto.randomUUID() }])
                    }
                  >
                    Add category tree
                  </Button>
                </div>
              </div>
            </Fieldset>
            <Field>
              <FieldLabel>Variant level published (blank for the root, 0 and up)</FieldLabel>
              <Input value={levelText} onChange={event => setLevelText(event.target.value)} />
            </Field>
            <Field>
              <FieldLabel>Currencies (three-letter codes, blank for any)</FieldLabel>
              <Input
                value={currencyText}
                placeholder="SEK, EUR"
                onChange={event => setCurrencyText(event.target.value)}
              />
            </Field>
            <Fieldset>
              <FieldsetLegend>Attribute mapping</FieldsetLegend>
              <div className={styles.links}>
                {mappingRows.length === 0 && (
                  <span className={styles.muted}>Attributes keep their own ids</span>
                )}
                {mappingRows.map(row => (
                  <div key={row.id} className={styles.link}>
                    <select
                      aria-label="Attribute"
                      className={styles.select}
                      value={row.attribute_id}
                      onChange={event =>
                        changeMapping(row.id, { attribute_id: event.target.value })
                      }
                    >
                      <option value="">Choose attribute</option>
                      {attributeChoices.map(attribute => (
                        <option key={attribute.id} value={attribute.id}>
                          {attribute.label}
                        </option>
                      ))}
                    </select>
                    <Input
                      aria-label="Field name in the channel"
                      placeholder="Field name"
                      value={row.target_field}
                      onChange={event =>
                        changeMapping(row.id, { target_field: event.target.value })
                      }
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      onClick={() => setMappingRows(mappingRows.filter(m => m.id !== row.id))}
                    >
                      Remove
                    </Button>
                  </div>
                ))}
                <div>
                  <Button
                    type="button"
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    onClick={() =>
                      setMappingRows([
                        ...mappingRows,
                        { attribute_id: '', target_field: '', id: crypto.randomUUID() }
                      ])
                    }
                  >
                    Add mapping
                  </Button>
                </div>
              </div>
            </Fieldset>
            {(problem ?? error) !== null && (
              <p className={dialogStyles.error} role="alert">
                {problem ?? errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                save.isPending ||
                label.trim() === '' ||
                (!channel && code === '') ||
                problem !== null
              }
            >
              {channel ? 'Save' : 'Create'}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

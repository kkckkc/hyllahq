import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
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
import { attributesQuery } from '../attributes/attributeQueries';
import { channelsQuery } from '../channels/channelQueries';
import { localesQuery } from '../locales/localeQueries';
import {
  type ColumnDraft,
  guessValueMap,
  type MappableAttribute,
  optionsOf,
  sampleCodes,
  takesReferenceSystem,
  takesValueMap,
  withAttribute
} from './transferDraft';
import styles from './TransfersPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The attributes a column can be mapped to: those in use. */
export const useMappableAttributes = () => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const mappable: MappableAttribute[] = (attributes.data ?? []).filter(
    attribute => !attribute.archived
  );
  return { mappable, error: attributes.error };
};

const ValueMapEditor = ({
  draft,
  attribute,
  samples,
  onChange
}: {
  draft: ColumnDraft;
  attribute: MappableAttribute;
  samples: readonly string[];
  onChange: (map: Record<string, string> | undefined) => void;
}) => {
  const [code, setCode] = useState('');
  const options = optionsOf(attribute);
  const map = draft.value_map ?? {};
  const entries = Object.entries(map);
  const set = (next: Record<string, string>) =>
    onChange(Object.keys(next).length === 0 ? undefined : next);
  const add = () => {
    const trimmed = code.trim();
    if (trimmed === '' || map[trimmed] !== undefined) return;
    set(guessValueMap([trimmed], options, map));
    setCode('');
  };

  return (
    <details className={styles.valueMap}>
      <summary>
        {entries.length === 0 ? 'Cells hold option codes' : `Value map, ${entries.length} codes`}
      </summary>
      <div className={styles.valueMapBody}>
        {entries.length === 0 && samples.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              set(guessValueMap(sampleCodes(samples, attribute.type === 'multi_select'), options))
            }
          >
            Map the codes in the sample
          </Button>
        )}
        {entries.map(([from, to]) => (
          <div key={from} className={styles.valueMapRow}>
            <span className={styles.mono}>{from}</span>
            <span aria-hidden="true">→</span>
            <select
              aria-label={`Option for ${from}`}
              className={styles.select}
              data-unmapped={to === '' || undefined}
              value={to}
              onChange={event => set({ ...map, [from]: event.target.value })}
            >
              <option value="">Choose…</option>
              {options.map(option => (
                <option key={option.code} value={option.code}>
                  {option.label} ({option.code})
                </option>
              ))}
            </select>
            <button
              type="button"
              className={styles.textButton}
              aria-label={`Remove ${from}`}
              onClick={() => {
                const { [from]: _, ...rest } = map;
                set(rest);
              }}
            >
              Remove
            </button>
          </div>
        ))}
        <div className={styles.valueMapRow}>
          <Input
            aria-label={`Upstream code for ${draft.column}`}
            size="sm"
            value={code}
            placeholder="Upstream code"
            onChange={event => setCode(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                add();
              }
            }}
          />
          <Button size="sm" variant="ghost" onClick={add} disabled={code.trim() === ''}>
            Add code
          </Button>
        </div>
        <p className={styles.muted}>
          With a value map, a code it does not list is reported on its record.
        </p>
      </div>
    </details>
  );
};

/**
 * How each column of a file is imported: the attribute, locale and channel it sets, and how its
 * cells are read. The column that identifies records is not mapped.
 */
export const MappingTable = ({
  drafts,
  matchColumn,
  samplesOf,
  onChange
}: {
  drafts: readonly ColumnDraft[];
  matchColumn: string;
  /** The non-empty sample cells of a column, if a file was read. */
  samplesOf: (index: number) => readonly string[];
  onChange: (index: number, next: ColumnDraft) => void;
}) => {
  const workspace = useWorkspaceId();
  const { mappable } = useMappableAttributes();
  const locales = useQuery(localesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const enabledLocales = (locales.data ?? []).filter(locale => locale.enabled);
  const attributeOf = (id: string | null) =>
    mappable.find(attribute => attribute.id === id) ?? null;

  return (
    <div className={styles.scroll}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Column</TableHead>
            <TableHead>Sample</TableHead>
            <TableHead>Attribute</TableHead>
            <TableHead>Locale</TableHead>
            <TableHead>Channel</TableHead>
            <TableHead>Cells</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {drafts.map((draft, index) => {
            const attribute = attributeOf(draft.attribute_id);
            const isKey = draft.column === matchColumn;
            const samples = samplesOf(index);
            const change = (next: ColumnDraft) => onChange(index, next);
            return (
              <TableRow key={draft.column}>
                <TableCell className={styles.mono}>{draft.column}</TableCell>
                <TableCell className={styles.sample}>{samples[0] ?? ''}</TableCell>
                <TableCell>
                  {isKey ? (
                    <span className={styles.muted}>Identifier</span>
                  ) : (
                    <select
                      aria-label={`Attribute for ${draft.column}`}
                      className={styles.select}
                      data-unmapped={draft.attribute_id === null || undefined}
                      value={draft.attribute_id ?? ''}
                      onChange={event =>
                        change(withAttribute(draft, attributeOf(event.target.value)))
                      }
                    >
                      <option value="">Ignore column</option>
                      {mappable.map(candidate => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.label} ({candidate.code})
                        </option>
                      ))}
                    </select>
                  )}
                </TableCell>
                <TableCell>
                  {!isKey && attribute?.localizable && (
                    <select
                      aria-label={`Locale for ${draft.column}`}
                      className={styles.select}
                      value={draft.locale}
                      onChange={event => change({ ...draft, locale: event.target.value })}
                    >
                      <option value="">Choose…</option>
                      {enabledLocales.map(locale => (
                        <option key={locale.code} value={locale.code}>
                          {locale.label}
                        </option>
                      ))}
                    </select>
                  )}
                </TableCell>
                <TableCell>
                  {!isKey && attribute?.scopable && (
                    <select
                      aria-label={`Channel for ${draft.column}`}
                      className={styles.select}
                      value={draft.channel}
                      onChange={event => change({ ...draft, channel: event.target.value })}
                    >
                      <option value="">Choose…</option>
                      {(channels.data ?? []).map(channel => (
                        <option key={channel.code} value={channel.code}>
                          {channel.label}
                        </option>
                      ))}
                    </select>
                  )}
                </TableCell>
                <TableCell>
                  {!isKey && attribute && takesValueMap(attribute) && (
                    <ValueMapEditor
                      draft={draft}
                      attribute={attribute}
                      samples={samples}
                      onChange={valueMap => {
                        const { value_map: _, ...rest } = draft;
                        change(valueMap ? { ...rest, value_map: valueMap } : rest);
                      }}
                    />
                  )}
                  {!isKey && attribute && takesReferenceSystem(attribute) && (
                    <Input
                      aria-label={`Identifier system of the references in ${draft.column}`}
                      size="sm"
                      value={draft.reference_system ?? ''}
                      placeholder="Record ids, or a system such as erp"
                      onChange={event => {
                        const { reference_system: _, ...rest } = draft;
                        const system = event.target.value.trim();
                        change(system === '' ? rest : { ...rest, reference_system: system });
                      }}
                    />
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
};

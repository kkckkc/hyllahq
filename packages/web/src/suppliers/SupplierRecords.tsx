import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { TrashIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { useQuickSearch } from '../search/quickSearchQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { supplierProductsQuery } from './supplierQueries';
import styles from './Suppliers.module.css';

/** Finds records and adds them to the supplier. */
const RecordFinder = ({
  held,
  onAdd
}: {
  held: ReadonlySet<string>;
  onAdd: (id: string) => void;
}) => {
  const workspace = useWorkspaceId();
  const [text, setText] = useState('');
  const search = useQuickSearch(workspace, text, true);
  return (
    <>
      <Input
        type="search"
        autoComplete="off"
        spellCheck={false}
        aria-label={t('suppliers.findRecords')}
        placeholder={t('suppliers.nameIdentifierOrId')}
        value={text}
        onChange={event => setText(event.target.value)}
      />
      {search.items.length > 0 && (
        <ul className={styles.results} aria-label={t('suppliers.findRecords')}>
          {search.items.map(item => (
            <li key={item.id}>
              <button
                type="button"
                className={styles.result}
                disabled={held.has(item.id)}
                onClick={() => onAdd(item.id)}
              >
                <span>{item.title}</span>
                {held.has(item.id) && <span>{t('suppliers.alreadyAdded')}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className={styles.muted} role="status">
        {search.failed
          ? t('suppliers.searchFailed')
          : text !== '' && !search.searching && search.items.length === 0
            ? t('suppliers.noMatch')
            : ''}
      </p>
    </>
  );
};

/** The records a supplier is responsible for, and so the only ones its people see. */
export const SupplierRecords = ({ supplierId }: { supplierId: string }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const products = useQuery(supplierProductsQuery(workspace, supplierId));
  const held = new Set(products.data?.map(product => product.id));

  const save = useMutation({
    mutationFn: (entityIds: string[]) =>
      api.suppliers.setProducts({ workspace, supplier_id: supplierId, entity_ids: entityIds }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['suppliers', workspace] })
  });
  const failure = products.error ?? save.error;

  return (
    <section className={styles.section} aria-label={t('suppliers.records')}>
      <h2 className={styles.sectionTitle}>{t('suppliers.records')}</h2>
      <p className={styles.muted}>{t('suppliers.recordsHelp')}</p>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      <RecordFinder held={held} onAdd={id => save.mutate([...held, id])} />
      {products.data?.length === 0 && <p className={styles.muted}>{t('suppliers.noRecords')}</p>}
      {products.data && products.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('suppliers.record')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {products.data.map(product => (
              <TableRow key={product.id}>
                <TableCell>{product.title}</TableCell>
                <TableCell>
                  <span className={styles.actions}>
                    <Button
                      variant="ghost"
                      tone="danger"
                      size="sm"
                      aria-label={t('common.remove')}
                      disabled={save.isPending}
                      onClick={() => save.mutate([...held].filter(id => id !== product.id))}
                    >
                      <TrashIcon />
                    </Button>
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
};

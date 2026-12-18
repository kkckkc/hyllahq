import { t } from '../i18n/i18n';
import type { PortalRequestDetail } from '@hyllahq/api-types/supplierPortalContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import styles from './Portal.module.css';
import { type Draft, draftKey, itemsOf, valueToText } from './portalValue';

type Attribute = PortalRequestDetail['attributes'][number];
type Product = PortalRequestDetail['products'][number];

const CHECK_DELAY_MS = 400;

const optionsOf = (attribute: Attribute) =>
  (
    (attribute.config as { options?: { code: string; label: string; retired?: boolean }[] })
      .options ?? []
  ).filter(option => option.retired !== true);

const statusText = (product: Product) => {
  switch (product.submission?.status) {
    case 'pending':
      return t('suppliers.waiting');
    case 'approved':
      return t('suppliers.accepted');
    case 'rejected':
      return t('suppliers.rejectedStatus');
    default:
      return t('suppliers.notSent');
  }
};

/** The input for a value, by the type of its attribute. */
const ValueInput = ({
  attribute,
  label,
  value,
  disabled,
  invalid,
  onChange
}: {
  attribute: Attribute;
  label: string;
  value: string;
  disabled: boolean;
  invalid: boolean;
  onChange: (text: string) => void;
}) => {
  if (attribute.type === 'select' || attribute.type === 'boolean') {
    const options =
      attribute.type === 'boolean'
        ? [
            { code: 'true', label: t('common.yes') },
            { code: 'false', label: t('common.no') }
          ]
        : optionsOf(attribute);
    return (
      <select
        className={styles.select}
        aria-label={label}
        aria-invalid={invalid}
        disabled={disabled}
        value={value}
        onChange={event => onChange(event.target.value)}
      >
        <option value="">{t('suppliers.yesNo')}</option>
        {options.map(option => (
          <option key={option.code} value={option.code}>
            {option.label}
          </option>
        ))}
      </select>
    );
  }
  return (
    <Input
      aria-label={label}
      aria-invalid={invalid}
      disabled={disabled}
      autoComplete="off"
      inputMode={attribute.type === 'number' ? 'decimal' : undefined}
      value={value}
      onChange={event => onChange(event.target.value)}
    />
  );
};

/** One record: the values asked for, checked as they are typed, and sent for review. */
export const PortalRecord = ({
  request,
  product
}: {
  request: PortalRequestDetail;
  product: Product;
}) => {
  const queryClient = useQueryClient();
  const editable = request.status === 'open' && product.submission?.status !== 'pending';

  const initial: Draft = Object.fromEntries(
    product.values.map(value => [
      draftKey(value.attribute_id, value.locale),
      valueToText(
        value.value,
        request.attributes.find(attribute => attribute.id === value.attribute_id)?.type ?? 'text'
      )
    ])
  );
  const [draft, setDraft] = useState<Draft>(initial);
  const [touched, setTouched] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>(product.submission?.errors ?? {});
  const [checking, setChecking] = useState(false);

  const { items, invalid } = itemsOf(draft, initial, request.attributes);

  // Asks the server whether the values would be accepted once typing pauses
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the text changes
  useEffect(() => {
    if (!touched || invalid.length > 0 || items.length === 0) {
      setChecking(false);
      return;
    }
    setChecking(true);
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const result = await api.supplierPortal.validate({
          request_id: request.id,
          entity_id: product.id,
          items
        });
        if (current) setErrors(result.errors);
      } catch {
        if (current) setErrors({});
      } finally {
        if (current) setChecking(false);
      }
    }, CHECK_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [draft]);

  const send = useMutation({
    mutationFn: () =>
      api.supplierPortal.submit({ request_id: request.id, entity_id: product.id, items }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['supplierPortal'] })
  });

  const change = (key: string, text: string) => {
    setTouched(true);
    setDraft({ ...draft, [key]: text });
  };
  const blocked =
    send.isPending ||
    checking ||
    items.length === 0 ||
    invalid.length > 0 ||
    Object.keys(errors).length > 0;
  const rejected = product.submission?.status === 'rejected';

  return (
    <section className={styles.record} aria-label={product.title}>
      <div className={styles.recordHeader}>
        <h2 className={styles.recordTitle}>{product.title}</h2>
        <span className={styles.muted}>{statusText(product)}</span>
      </div>
      {rejected && (
        <p className={styles.rejection} role="status">
          {product.submission?.comment
            ? t('suppliers.rejectedBecause', { comment: product.submission.comment })
            : t('suppliers.rejectedNoReason')}{' '}
          {t('suppliers.correctAndSend')}
        </p>
      )}
      <div className={styles.fields}>
        {request.attributes.flatMap(attribute =>
          (attribute.localizable ? request.locales : ['*']).map(locale => {
            const key = draftKey(attribute.id, locale);
            const label = attribute.localizable
              ? `${attribute.label} · ${locale}`
              : attribute.label;
            const problem =
              errors[key] ?? (invalid.includes(key) ? t('suppliers.notAValue') : null);
            return (
              <Field key={key}>
                <FieldLabel>{label}</FieldLabel>
                <ValueInput
                  attribute={attribute}
                  label={label}
                  value={draft[key] ?? ''}
                  disabled={!editable}
                  invalid={problem !== null}
                  onChange={text => change(key, text)}
                />
                {problem !== null && (
                  <span className={styles.error} role="alert">
                    {problem}
                  </span>
                )}
              </Field>
            );
          })
        )}
      </div>
      {send.error && <p role="alert">{errorMessage(send.error)}</p>}
      {editable && (
        <div className={styles.footer}>
          <span className={styles.ok} role="status">
            {checking
              ? t('suppliers.checking')
              : touched &&
                  items.length > 0 &&
                  invalid.length === 0 &&
                  Object.keys(errors).length === 0
                ? t('suppliers.looksRight')
                : ''}
          </span>
          <Button disabled={blocked} onClick={() => send.mutate()}>
            {rejected ? t('suppliers.sendAgain') : t('suppliers.send')}
          </Button>
        </div>
      )}
    </section>
  );
};

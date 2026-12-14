import { rich } from '../i18n/rich';
import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import styles from './WebhooksPage.module.css';

/** A signing secret, shown once, with how a receiver checks it. */
export const SecretField = ({ secret }: { secret: string }) => (
  <>
    <Field>
      <FieldLabel>{t('settings.signingSecret')}</FieldLabel>
      <span className={styles.secret}>
        <Input readOnly value={secret} onFocus={event => event.target.select()} />
        <Button
          type="button"
          variant="ghost"
          tone="neutral"
          onClick={() => void navigator.clipboard.writeText(secret)}
        >
          {t('common.copy')}
        </Button>
      </span>
    </Field>
    <p className={styles.muted}>
      {rich(t('settings.signatureHeader'), { header: <code>X-HyllaHQ-Signature: t=…,v1=…</code> })}
    </p>
  </>
);

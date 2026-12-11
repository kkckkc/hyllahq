import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import styles from './WebhooksPage.module.css';

/** A signing secret, shown once, with how a receiver checks it. */
export const SecretField = ({ secret }: { secret: string }) => (
  <>
    <Field>
      <FieldLabel>Signing secret</FieldLabel>
      <span className={styles.secret}>
        <Input readOnly value={secret} onFocus={event => event.target.select()} />
        <Button
          type="button"
          variant="ghost"
          tone="neutral"
          onClick={() => void navigator.clipboard.writeText(secret)}
        >
          Copy
        </Button>
      </span>
    </Field>
    <p className={styles.muted}>
      Each delivery has an <code>X-HyllaHQ-Signature: t=…,v1=…</code> header: the HMAC-SHA256 of the
      timestamp, a dot and the body, with this secret. Check it, and refuse old timestamps.
    </p>
  </>
);

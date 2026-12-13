import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import { Switch } from '@hyllahq/components/Switch';
import styles from '../attributes/AttributeDialog.module.css';
import type { OptionDraft } from '../attributes/attributeDraft';

/** The options of a select; saved ones can only be retired. */
export const OptionsEditor = ({
  options,
  onChange
}: {
  options: OptionDraft[];
  onChange: (options: OptionDraft[]) => void;
}) => {
  const update = (index: number, change: Partial<OptionDraft>) =>
    onChange(options.map((option, i) => (i === index ? { ...option, ...change } : option)));

  return (
    <div className={styles.options}>
      {options.map((option, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: options have no stable id until saved
        <div className={styles.option} key={index}>
          <Input
            aria-label="Option code"
            placeholder="code"
            value={option.code}
            readOnly={option.saved}
            onChange={event => update(index, { code: event.target.value })}
          />
          <Input
            aria-label="Option label"
            placeholder="Label"
            value={option.label}
            onChange={event => update(index, { label: event.target.value })}
          />
          <Switch checked={option.retired} onCheckedChange={retired => update(index, { retired })}>
            Retired
          </Switch>
          {option.saved ? (
            <span />
          ) : (
            <Button
              type="button"
              variant="ghost"
              tone="neutral"
              aria-label="Remove option"
              onClick={() => onChange(options.filter((_, i) => i !== index))}
            >
              ×
            </Button>
          )}
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          tone="neutral"
          size="sm"
          onClick={() =>
            onChange([...options, { code: '', label: '', retired: false, saved: false }])
          }
        >
          Add option
        </Button>
      </div>
    </div>
  );
};

import {
  AI_ANOMALY_CHECK_MAX_RECORDS,
  AI_MODEL_PROVIDERS,
  type AiConfig,
  type AiModelProvider
} from '@hyllahq/api-types/aiContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Ai.module.css';
import { aiConfigQuery } from './aiQueries';

const PROVIDER_NAMES: Record<AiModelProvider, string> = {
  openai: 'OpenAI', // i18n-ignore
  openrouter: 'OpenRouter' // i18n-ignore
};

const AiSettingsForm = ({ config }: { config: AiConfig }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const toasts = useToast();
  const [enabled, setEnabled] = useState(config.enabled);
  const [provider, setProvider] = useState(config.provider);
  const [apiKey, setApiKey] = useState('');
  const [removeKey, setRemoveKey] = useState(false);
  const [baseUrl, setBaseUrl] = useState(config.base_url ?? '');
  const [model, setModel] = useState(config.model ?? '');
  const [temperature, setTemperature] = useState(config.temperature?.toString() ?? '');
  const [systemPrompt, setSystemPrompt] = useState(config.system_prompt ?? '');
  const [anomalyCheck, setAnomalyCheck] = useState(config.anomaly_check);
  const [anomalyMax, setAnomalyMax] = useState(config.anomaly_check_max_records.toString());

  const save = useMutation({
    mutationFn: () =>
      api.ai.updateConfig({
        workspace,
        enabled,
        provider,
        ...(removeKey ? { api_key: null } : apiKey.trim() === '' ? {} : { api_key: apiKey.trim() }),
        base_url: provider === 'openai' ? baseUrl.trim() || null : null,
        model: model.trim() || null,
        temperature: temperature === '' ? null : Number(temperature),
        system_prompt: systemPrompt.trim() || null,
        anomaly_check: anomalyCheck,
        ...(anomalyMax === '' ? {} : { anomaly_check_max_records: Number(anomalyMax) })
      }),
    onSuccess: saved => {
      setApiKey('');
      setRemoveKey(false);
      queryClient.setQueryData(aiConfigQuery(workspace).queryKey, saved);
      void queryClient.invalidateQueries({ queryKey: ['ai', workspace] });
      toasts.add({ title: t('ai.saved') });
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <form className={styles.form} onSubmit={submit}>
      {save.error && <p role="alert">{errorMessage(save.error)}</p>}
      {config.enabled && !config.available && <p role="status">{t('ai.notAvailable')}</p>}
      <Checkbox checked={enabled} onCheckedChange={setEnabled}>
        {t('ai.enabled')}
      </Checkbox>
      <Field>
        <FieldLabel>{t('ai.modelProvider')}</FieldLabel>
        <Select
          items={AI_MODEL_PROVIDERS.map(value => ({ value, label: PROVIDER_NAMES[value] }))}
          value={provider}
          onValueChange={value => setProvider(value as AiModelProvider)}
        >
          <SelectTrigger aria-label={t('ai.modelProvider')} />
          <SelectContent>
            {AI_MODEL_PROVIDERS.map(value => (
              <SelectItem key={value} value={value}>
                {PROVIDER_NAMES[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field>
        <FieldLabel optional={false}>{t('ai.apiKey')}</FieldLabel>
        <Input
          type="password"
          autoComplete="off"
          disabled={!config.can_store_keys || removeKey}
          value={apiKey}
          onChange={event => setApiKey(event.target.value)}
        />
        <FieldDescription>
          {!config.can_store_keys
            ? t('ai.keyCannotBeStored')
            : config.has_api_key
              ? t('ai.keyStored')
              : config.installation_providers.includes(provider)
                ? t('ai.keyFromInstallation')
                : null}
        </FieldDescription>
      </Field>
      {config.has_api_key && (
        <Checkbox checked={removeKey} onCheckedChange={setRemoveKey}>
          {t('ai.removeKey')}
        </Checkbox>
      )}
      {provider === 'openai' && (
        <Field>
          <FieldLabel>{t('ai.baseUrl')}</FieldLabel>
          <Input type="url" value={baseUrl} onChange={event => setBaseUrl(event.target.value)} />
          <FieldDescription>{t('ai.baseUrlHint')}</FieldDescription>
        </Field>
      )}
      <Field>
        <FieldLabel>{t('ai.model')}</FieldLabel>
        <Input value={model} onChange={event => setModel(event.target.value)} />
        <FieldDescription>{t('ai.modelHint')}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel>{t('ai.temperature')}</FieldLabel>
        <Input
          type="number"
          min={0}
          max={2}
          step={0.1}
          value={temperature}
          onChange={event => setTemperature(event.target.value)}
        />
        <FieldDescription>{t('ai.modelHint')}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel>{t('ai.systemPrompt')}</FieldLabel>
        <textarea
          className={styles.textarea}
          aria-label={t('ai.systemPrompt')}
          maxLength={4000}
          value={systemPrompt}
          onChange={event => setSystemPrompt(event.target.value)}
        />
      </Field>
      <Checkbox checked={anomalyCheck} onCheckedChange={setAnomalyCheck}>
        {t('ai.anomalyCheck')}
      </Checkbox>
      {anomalyCheck && (
        <Field>
          <FieldLabel>{t('ai.anomalyCheckMax')}</FieldLabel>
          <Input
            type="number"
            required
            min={1}
            max={AI_ANOMALY_CHECK_MAX_RECORDS}
            step={1}
            value={anomalyMax}
            onChange={event => setAnomalyMax(event.target.value)}
          />
          <FieldDescription>{t('ai.anomalyCheckHint')}</FieldDescription>
        </Field>
      )}
      <div>
        <Button type="submit" disabled={save.isPending}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
};

export const AiSettingsPage = () => {
  const workspace = useWorkspaceId();
  const config = useQuery(aiConfigQuery(workspace));
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.settings')}
        title={t('ai.title')}
        subtitle={t('ai.subtitle')}
      />
      {config.error && <p role="alert">{errorMessage(config.error)}</p>}
      {config.data && <AiSettingsForm key={workspace} config={config.data} />}
    </div>
  );
};

import type { Channel } from '@hyllahq/api-types/channelsContract';
import {
  DEFAULT_ASSETS_FOLDER,
  type DeliveryAssets,
  type DeliveryFollows,
  type DeliveryFormat,
  type DeliveryMethod,
  type DeliveryTarget,
  isFeedFormat,
  type RollbackSetup,
  sendsAssetFiles,
  supportsAssetFiles,
  supportsAssets,
  supportsChanges,
  supportsFastPath,
  supportsReleases
} from '@hyllahq/api-types/deliveriesContract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { attributesQuery } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import {
  amazonDraftOf,
  amazonSettingsOf,
  fastPathWithin,
  offerFieldsOf
} from '../channels/amazonDraft';
import {
  type DeliveryRuleRow,
  deliveryRuleRowsOf,
  rulesInUse,
  validationRulesOf
} from '../channels/deliveryRules';
import {
  columnRowsOf,
  exportFieldsOf,
  templateOf,
  withoutLinkParts
} from '../channels/deliveryTemplateDraft';
import { gdsnDraftOf, gdsnSettingsOf } from '../channels/gdsnDraft';
import { merchantDraftOf, merchantSettingsOf } from '../channels/merchantDraft';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { configOf } from './deliveryLabels';
import { missingIn, rowsForFormat } from './formatLayout';
import { useFormatLayout } from './useFormatLayout';
import { useUpdatesDraft } from './useUpdatesDraft';

/** The languages a copy is most likely for: those of the channel its original does not have. */
export const firstLocale = (
  { locale_codes }: Pick<Channel, 'locale_codes'>,
  copied: Pick<DeliveryTarget, 'locale'> | null
) => locale_codes.find(code => code !== copied?.locale) ?? copied?.locale ?? locale_codes[0] ?? '';

/** What of a target is saved on its own: where it is sent, when, or what the file holds. */
export type TargetPart = 'destination' | 'updates' | 'file';

/** A target as it is being made or edited. */
export const useTargetDraft = ({
  channel,
  target,
  copied = null
}: {
  channel: Channel;
  /** Null for a new one */
  target: DeliveryTarget | null;
  /** What a new one starts as, apart from its name, language and credentials */
  copied?: DeliveryTarget | null;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const source = target ?? copied;
  const [name, setName] = useState(target?.name ?? '');
  const [method, setMethod] = useState<DeliveryMethod>(source?.method ?? 'file');
  const [format, setFormat] = useState<DeliveryFormat>(source?.format ?? 'json');
  const [locale, setLocale] = useState(target?.locale ?? firstLocale(channel, copied));
  const canConfigureRollback = useCan('data.view');
  const currentRollback = target?.rollback_enabled ? 'track' : 'off';
  const [rollback, setRollback] = useState<RollbackSetup>(
    source?.rollback_enabled ? 'track' : 'off'
  );
  const [config, setConfig] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(source?.config ?? {}).map(([k, v]) => [k, String(v)]))
  );
  const [secret, setSecret] = useState('');
  const [refreshToken, setRefreshToken] = useState('');
  const [gdsn, setGdsn] = useState(() => gdsnDraftOf(source?.gdsn ?? null));
  const [amazon, setAmazon] = useState(() => amazonDraftOf(source?.amazon ?? null));
  const [merchant, setMerchant] = useState(() => merchantDraftOf(source?.merchant ?? null));
  const [columns, setColumns] = useState(() =>
    source?.output_template ? columnRowsOf(source.output_template) : null
  );
  const [chosenAssets, setAssets] = useState<DeliveryAssets>(source?.assets ?? 'none');
  const canUploadAssets = supportsAssetFiles(method, format);
  // As the server has it when the method can no longer take files
  const assets = chosenAssets === 'files' && !canUploadAssets ? 'links' : chosenAssets;
  const [assetsFolder, setAssetsFolder] = useState(source?.assets_folder ?? DEFAULT_ASSETS_FOLDER);
  const folder = assetsFolder.trim() === '' ? DEFAULT_ASSETS_FOLDER : assetsFolder;
  const attributes = useQuery(attributesQuery(workspace));
  const formatLayout = useFormatLayout(
    { channel, format, columns },
    attributes.data && exportFieldsOf(channel, attributes.data)
  );
  const missing = (formatLayout && missingIn(formatLayout)) ?? [];
  const updates = useUpdatesDraft({
    target,
    source,
    channel: channel.code,
    locale,
    onlyLive: !supportsReleases(format),
    canSendChanges: supportsChanges(method, format),
    lacksSources: missing.length > 0
  });
  const isAmazon = format === 'amazon_listings';
  const isMerchant = format === 'google_merchant';
  const [chosenFastPath, setFastPath] = useState(source?.fast_path ?? null);
  // An Amazon target updates its price and stock only
  const offerFields = isAmazon ? offerFieldsOf(amazon) : undefined;
  const offersChanges =
    supportsChanges(method, format) && (updates.mode === 'automatic' || updates.mode === 'manual');
  const send = offersChanges ? updates.send : 'everything';
  // What is sent only changes has them all already
  const canFastPath =
    supportsFastPath(method, format) && offerFields?.length !== 0 && send === 'everything';
  const fastPath = fastPathWithin(chosenFastPath, offerFields);
  // A feed always is, by sending it again; a GDSN, an Amazon and a Merchant Center target cannot be
  const noRollback = isFeedFormat(format) || format === 'gdsn_xml' || isAmazon || isMerchant;
  const [allRules, setAllRules] = useState(() =>
    deliveryRuleRowsOf(source?.validation_rules ?? [], columns ?? [])
  );
  const rules = rulesInUse(allRules, columns ?? []);
  // The others come back when their columns have a template again
  const setRules = (next: DeliveryRuleRow[]) =>
    setAllRules([...next, ...allRules.filter(rule => !rules.includes(rule))]);

  // As this form has it, which can differ in form from what the server sent
  const file = JSON.stringify([
    columns && templateOf(columns),
    assets,
    folder,
    validationRulesOf(rules, columns ?? []),
    chosenFastPath
  ]);
  const [initialFile] = useState(file);

  const place = JSON.stringify([method, format, locale, configOf(method, config)]);
  const [initialPlace] = useState(place);
  const layout = JSON.stringify([
    columns === null ? { assets } : templateOf(columns),
    sendsAssetFiles({ method, format, assets, output_template: columns && templateOf(columns) })
      ? folder
      : null
  ]);
  const [initialLayout] = useState(layout);

  const save = useMutation({
    mutationFn: (part: TargetPart | 'new') => {
      const sent = rowsForFormat(columns, format);
      const follows: DeliveryFollows | null =
        updates.mode === null ? null : updates.mode === 'releases' ? 'releases' : 'live';
      const live = updates.liveOf(target);
      const settled = {
        // Settled once, when the target is made or by someone who chooses for an undecided one
        ...(target?.follows == null && follows !== null ? { follows } : {}),
        ...(live === undefined ? {} : { live })
      };
      const file = {
        validation_rules: validationRulesOf(rules, (isAmazon ? null : sent) ?? []),
        output_template:
          sent === null || isAmazon
            ? null
            : templateOf(format === 'json' || format === 'csv' ? sent : withoutLinkParts(sent)),
        assets: supportsAssets(format) ? assets : ('none' as const),
        assets_folder: folder,
        fast_path: canFastPath ? fastPath : null
      };
      // Tracking is turned off when a target becomes one that has no such choice
      const tracked = {
        rollback: noRollback
          ? currentRollback === 'off'
            ? undefined
            : ('off' as const)
          : rollback === currentRollback || follows === 'live'
            ? undefined
            : rollback
      };
      const destination = {
        name,
        method,
        format,
        locale,
        config: configOf(method, config),
        amazon: isAmazon ? amazonSettingsOf(amazon) : null,
        merchant: isMerchant ? merchantSettingsOf(merchant) : null,
        gdsn: format === 'gdsn_xml' ? gdsnSettingsOf(gdsn, method === 'sftp') : null,
        secret:
          secret === ''
            ? undefined
            : isAmazon
              ? JSON.stringify({ client_secret: secret, refresh_token: refreshToken })
              : secret
      };
      const place = { workspace, channel: channel.code };
      if (target === null) {
        return api.deliveries.create({
          ...place,
          ...destination,
          ...settled,
          ...tracked,
          ...file,
          send
        });
      }
      return api.deliveries.update({
        ...place,
        id: target.id,
        // Another format can take away what was chosen for the file, or how rollbacks are followed
        ...(part === 'destination' && { ...destination, ...tracked, ...file, send }),
        ...(part === 'updates' && {
          ...settled,
          ...tracked,
          send,
          ...(send === 'changes' && { fast_path: null })
        }),
        ...(part === 'file' && file)
      });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['deliveries', workspace] })
  });

  /** Whether what the file holds differs from what is saved */
  const fileChanged = target !== null && file !== initialFile;

  return {
    channel,
    target,
    name,
    setName,
    method,
    // The Amazon and the Merchant Center methods only go with their own formats
    changeMethod: (next: DeliveryMethod) => {
      setMethod(next);
      if (next === 'amazon') setFormat('amazon_listings');
      else if (next === 'google_merchant') setFormat('google_merchant');
      else if (isAmazon || isMerchant) setFormat('json');
    },
    format,
    changeFormat: (next: DeliveryFormat) => {
      setFormat(next);
      if (next === 'amazon_listings') setMethod('amazon');
      else if (next === 'google_merchant') setMethod('google_merchant');
      else if (method === 'amazon' || method === 'google_merchant') setMethod('file');
    },
    locale,
    setLocale,
    field: (key: string) => config[key] ?? '',
    setField: (key: string) => (value: string) => setConfig({ ...config, [key]: value }),
    secret,
    setSecret,
    refreshToken,
    setRefreshToken,
    keepsSecret: target !== null && target.method === method && target.has_secret,
    gdsn,
    setGdsn,
    amazon,
    setAmazon,
    merchant,
    setMerchant,
    updates,
    /** Whether it can be chosen that only changes are sent */
    offersChanges,
    send,
    /** Whether it has price and stock updates that go when only changes are sent */
    dropsFastPath: send === 'changes' && chosenFastPath !== null,
    /** Whether what is changed has a target that is sent only changes get everything again */
    sendsAgain:
      target?.send === 'changes' &&
      send === 'changes' &&
      (place !== initialPlace || layout !== initialLayout),
    rollback: canConfigureRollback && !noRollback ? rollback : null,
    setRollback,
    canFastPath,
    offerFields,
    fastPath,
    setFastPath,
    rules,
    setRules,
    columns,
    setColumns,
    /** What a file has of the assets of records; with columns of its own, what their URLs are */
    assets,
    setAssets,
    canUploadAssets,
    assetsFolder,
    setAssetsFolder,
    /** The attributes the format requires that have no source, once that is known */
    missing,
    fileChanged,
    save
  };
};

export type TargetDraft = ReturnType<typeof useTargetDraft>;

import type { Rendition } from '@hyllahq/api-types/assetDeliveryContract';
import { ASSET_PARTS, type AssetPart } from '@hyllahq/api-types/deliveryColumns';
import { ASSET_KINDS, type AssetKind } from '@hyllahq/api-types/assetsContract';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useQuery } from '@tanstack/react-query';
import { assetRolesQuery } from '../assets/entityAssetQueries';
import type { AssetChoice } from '../channels/deliveryTemplateDraft';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Targets.module.css';

const KIND_LABELS: Record<AssetKind, () => string> = {
  image: () => t('targets.assetImages'),
  video: () => t('targets.assetVideos'),
  document: () => t('targets.assetDocuments')
};

const PART_LABELS: Record<AssetPart, () => string> = {
  url: () => t('targets.linkUrl'),
  name: () => t('targets.linkName'),
  alt: () => t('targets.assetAlt'),
  id: () => t('targets.linkId')
};

/** Stands for no choice, as a select has no empty one. */
const ANY = '';

const Choice = ({
  name,
  label,
  any,
  items,
  value = ANY,
  onChange
}: {
  name: string;
  label: string;
  /** What it is called when nothing is chosen */
  any: string;
  items: { value: string; label: string }[];
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) => {
  const all = [{ value: ANY, label: any }, ...items];
  // One saved earlier that is gone
  if (!all.some(item => item.value === value)) all.push({ value, label: value });
  return (
    <Select
      name={name}
      items={all}
      value={value}
      onValueChange={next => onChange(next === null || next === ANY ? undefined : next)}
    >
      <SelectTrigger aria-label={label} className={styles.source} />
      <SelectContent>
        {all.map(item => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

/** Which assets of a record a column has, and what of them. */
export const AssetSourceFields = ({
  id,
  column,
  choice,
  renditions,
  onChange
}: {
  id: string;
  column: string;
  choice: AssetChoice;
  renditions: readonly Pick<Rendition, 'code'>[];
  onChange: (choice: AssetChoice) => void;
}) => {
  const roles = useQuery(assetRolesQuery(useWorkspaceId())).data ?? [];
  const role = roles.find(({ code }) => code === choice.role);
  const kinds = role?.kinds ?? ASSET_KINDS;
  /** The choice without what was not chosen, so that it compares equal to what is saved. */
  const change = (patch: { [K in keyof AssetChoice]: AssetChoice[K] | undefined }) =>
    onChange(
      Object.fromEntries(
        Object.entries({ ...choice, ...patch }).filter(([, value]) => value !== undefined)
      )
    );
  return (
    <>
      <Choice
        name={`${id}-role`}
        label={t('targets.assetRoleOf', { column })}
        any={t('targets.assetAnyRole')}
        items={roles.map(({ code, label }) => ({ value: code, label }))}
        value={choice.role}
        onChange={next => change({ role: next, kind: undefined })}
      />
      {(kinds.length > 1 || choice.kind !== undefined) && (
        <Choice
          name={`${id}-kind`}
          label={t('targets.assetKindOf', { column })}
          any={t('targets.assetAnyKind')}
          items={kinds.map(kind => ({ value: kind, label: KIND_LABELS[kind]() }))}
          value={choice.kind}
          onChange={next => change({ kind: next as AssetChoice['kind'] })}
        />
      )}
      <Choice
        name={`${id}-number`}
        label={t('targets.assetNumberOf', { column })}
        any={t('targets.assetAll')}
        items={[{ value: 'first', label: t('targets.assetFirst') }]}
        value={choice.first ? 'first' : undefined}
        onChange={next => change({ first: next === undefined ? undefined : true })}
      />
      <Choice
        name={`${id}-asset-part`}
        label={t('targets.assetPartOf', { column })}
        any={t('targets.assetWhole')}
        items={ASSET_PARTS.map(part => ({ value: part, label: PART_LABELS[part]() }))}
        value={choice.part}
        onChange={next => change({ part: next as AssetPart | undefined, rendition: undefined })}
      />
      {choice.part === 'url' && (renditions.length > 1 || choice.rendition !== undefined) && (
        <Choice
          name={`${id}-rendition`}
          label={t('targets.assetRenditionOf', { column })}
          any={t('targets.assetFirstRendition')}
          items={renditions.map(({ code }) => ({ value: code, label: code }))}
          value={choice.rendition}
          onChange={next => change({ rendition: next })}
        />
      )}
    </>
  );
};

import type { DatabaseAdapter } from '../../db/database';
import { recordChanges, type ChangeSetHandle } from '../history/historyService';
import type { AssetLinkDb } from './db/assetLinksDatabase';

type Context = {
  workspaceId: string;
  actor: string;
  changeSet?: ChangeSetHandle;
};

/** The name an asset has when a version is written, so that history reads after it is renamed. */
const nameOf = async (tx: DatabaseAdapter, link: AssetLinkDb) =>
  (await tx.assets.getAsset(link.workspace_id, link.asset_id))?.name ?? null;

/** The channels a link is limited to, sorted; none when it goes to every channel. */
export const channelsOf = async (tx: DatabaseAdapter, link: AssetLinkDb) =>
  (await tx.assetDelivery.listLinkChannels(link.workspace_id, [link.id])).map(
    row => row.channel_code
  );

/** A link as a version of its record holds it. */
export const linkState = (
  link: AssetLinkDb | undefined,
  name: string | null,
  channels: readonly string[]
) =>
  link && {
    asset_id: link.asset_id,
    asset_name: name,
    role: link.role_code,
    sort_order: link.sort_order,
    channels: channels.toSorted()
  };

/** A hide as a version of the record that hides holds it: which link, and where that is. */
export const hiddenState = (link: AssetLinkDb | undefined, name: string | null) =>
  link && {
    asset_id: link.asset_id,
    asset_name: name,
    role: link.role_code,
    linked_on: link.entity_id
  };

/**
 * Linking, moving, ordering and unlinking are changes to the record the asset is linked on. None of
 * them changes the channels of a link, so run it while the link is stored: unlinking drops them.
 */
export const recordLinkChange = async (
  tx: DatabaseAdapter,
  context: Context,
  before: AssetLinkDb | undefined,
  after: AssetLinkDb | undefined
) => {
  const link = (after ?? before)!;
  // The two states name different assets when a restore moves the link back to an earlier one
  const beforeName = before ? await nameOf(tx, before) : null;
  const afterName = after ? await nameOf(tx, after) : null;
  const channels = await channelsOf(tx, link);
  await recordChanges(tx, context, [
    {
      entityId: link.entity_id,
      kind: 'asset',
      targetKey: link.id,
      old: linkState(before, beforeName, channels) ?? null,
      new: linkState(after, afterName, channels) ?? null
    }
  ]);
};

/** Limiting a link to other channels is a change to the record the asset is linked on. */
export const recordChannelChange = async (
  tx: DatabaseAdapter,
  context: Context,
  link: AssetLinkDb,
  before: readonly string[],
  after: readonly string[]
) => {
  const name = await nameOf(tx, link);
  await recordChanges(tx, context, [
    {
      entityId: link.entity_id,
      kind: 'asset',
      targetKey: link.id,
      old: linkState(link, name, before),
      new: linkState(link, name, after)
    }
  ]);
};

/** Hiding and showing an inherited link are changes to the record that hides it. */
export const recordHiddenChange = async (
  tx: DatabaseAdapter,
  context: Context,
  entityId: string,
  link: AssetLinkDb,
  hidden: boolean
) => {
  const state = hiddenState(link, await nameOf(tx, link)) ?? null;
  await recordChanges(tx, context, [
    {
      entityId,
      kind: 'asset_hidden',
      targetKey: link.id,
      old: hidden ? null : state,
      new: hidden ? state : null
    }
  ]);
};

/** Alt text as a version of its record holds it; the target of the change is `link|locale`. */
const altState = (locale: string, text: string | undefined, name: string | null) =>
  text === undefined ? null : { asset_name: name, locale, text };

/** Setting, changing and clearing the alt text of a link are changes to the record it is on. */
export const recordAltChange = async (
  tx: DatabaseAdapter,
  context: Context,
  link: AssetLinkDb,
  locale: string,
  before: string | undefined,
  after: string | undefined
) => {
  const name = await nameOf(tx, link);
  await recordChanges(tx, context, [
    {
      entityId: link.entity_id,
      kind: 'asset_alt',
      targetKey: `${link.id}|${locale}`,
      old: altState(locale, before, name),
      new: altState(locale, after, name)
    }
  ]);
};

import type { BatteryCategory } from '@hyllahq/api-types/passportContract';
import type { RegistrationProblem } from '@hyllahq/api-types/passportRegistry';
import type { DatabaseAdapter } from '../../db/database';
import { entityChain } from '../values/valueService';
import type { PassportRegistryDb } from './db/passportRegistryDatabase';
import { buildEuBattery, categoryOf, type EuBattery } from './euBattery/buildEuBattery';
import { checkEuBattery, fieldLabel } from './euBattery/checkEuBattery';
import { itemLinks } from './itemLinks';
import type { PassportItemLot } from './itemPassportService';
import { type BuiltPassport, buildPassport } from './passportService';

/** When anything the passport of an item shows was last changed. */
const lastUpdate = async (
  db: DatabaseAdapter,
  registry: PassportRegistryDb,
  recordId: string,
  { lot, batch }: PassportItemLot
) => {
  const workspaceId = registry.workspace_id;
  const chain = await entityChain(db, workspaceId, recordId);
  const dates = [registry.updated_at, lot.updated_at, ...(batch ? [batch.updated_at] : [])];
  for (const id of chain) {
    const entity = await db.entities.getEntity(workspaceId, id);
    if (entity !== null) dates.push(entity.updated_at);
  }
  for (const candidate of await db.values.listCandidates(workspaceId, chain)) {
    dates.push(candidate.updated_at);
  }
  const lots = batch === null ? [lot.id] : [lot.id, batch.id];
  const values = await db.lots.latestValueUpdate(workspaceId, lots);
  if (values !== null) dates.push(values);
  return new Date(Math.max(...dates.map(date => date.getTime())));
};

export type EuPassport = {
  identifier: string;
  /** Null when the passport names no battery category */
  document: EuBattery | null;
  category: BatteryCategory | null;
  problems: RegistrationProblem[];
};

/**
 * The passport of a serial item in the format of the Commission, as the EU registry reads it, or
 * null when the channel has no passport of it. It is made of what anyone sees: restricted data is
 * never in it.
 *
 * Its identifier is the one the item was submitted with, since the registry does not change that,
 * and before that the link the item has now.
 */
export const buildEuPassport = async (
  db: DatabaseAdapter,
  publicUrl: string,
  registry: PassportRegistryDb,
  recordId: string,
  itemId: string
): Promise<EuPassport | null> => {
  const { workspace_id: workspace, channel_code: channel } = registry;
  const locales = (await db.locales.getChannel(workspace, channel))?.locale_codes ?? [];
  const passports: BuiltPassport[] = [];
  for (const locale of locales.length === 0 ? [undefined] : locales) {
    const built = await buildPassport(db, workspace, channel, recordId, { locale, item: itemId });
    if (built === null) return null;
    passports.push(built);
  }
  const { settings, item, fields } = passports[0]!;
  if (item === null) return null;
  const [link] = await itemLinks(db, publicUrl, workspace, settings, recordId, [item]);
  const [registration] = await db.passportRegistry.listItemRegistrations(
    workspace,
    registry.environment,
    [itemId]
  );
  const submitted = registration?.status === 'submitted' || registration?.status === 'registered';
  const identifier = submitted ? registration.identifier : link!.link;

  const { data } = passports[0]!.passport;
  const category = categoryOf(data);
  const document = buildEuBattery({
    page: link!.page,
    identifier,
    registrant: registry.registrant,
    serial: item.lot.code,
    batch: item.batch?.code ?? null,
    updatedAt: await lastUpdate(db, registry, recordId, item),
    locales: passports.map(({ passport }) => ({ locale: passport.locale, data: passport.data }))
  });
  const problems: RegistrationProblem[] =
    category === null || document === null
      ? [
          {
            kind: data['category'] === undefined ? 'missing' : 'invalid',
            field: fieldLabel('category', fields),
            message: ''
          }
        ]
      : checkEuBattery(document, category, data, fields);
  return { identifier, document, category, problems };
};

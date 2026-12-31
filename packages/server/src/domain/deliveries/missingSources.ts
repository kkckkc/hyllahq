import { hasSetAttributes } from '@hyllahq/api-types/formatAttributes';
import { fillsOf, missingAttributes, type SourceContext } from '@hyllahq/api-types/formatSources';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { PermanentJobError } from '../jobs/jobRetry';
import type { ChannelDb } from '../locales/db/localesDatabase';
import type { ExportedEntity } from '../variants/flattenExport';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';
import { checkDelivery } from './deliveryValidation';

type Target = Pick<DeliveryTargetDb, 'format' | 'output_template'>;

const messageFor = ({ name }: Pick<DeliveryTargetDb, 'name'>, missing: readonly string[]) =>
  `${name} has no source for attributes that its format requires: ${missing.join(', ')}`;

/** Live data cannot be sent, as every product would be held back for the same reason. */
export class MissingSourcesError extends PermanentJobError {
  constructor(target: Pick<DeliveryTargetDb, 'name'>, missing: readonly string[]) {
    super(messageFor(target, missing));
  }
}

/** The refusal of the API for a target that lacks sources. */
export const missingSourcesRefusal = (
  target: Pick<DeliveryTargetDb, 'name'>,
  missing: readonly string[]
) =>
  new ORPCError('BAD_REQUEST', {
    message: messageFor(target, missing),
    data: { missing_sources: missing }
  });

const loadContext = async (
  db: DatabaseAdapter,
  channel: ChannelDb
): Promise<Pick<SourceContext, 'fields' | 'fills'>> => {
  const { workspace_id: workspace, code, attribute_mappings, templates } = channel;
  const [attributes, assets, trees] = await Promise.all([
    db.attributes.listAttributes(workspace, false),
    db.assetDelivery.getChannelConfig(workspace, code),
    db.categories.listTrees(workspace)
  ]);
  const mapped = new Set(attribute_mappings.map(mapping => mapping.attribute_id));
  return {
    fields: new Set([
      ...[...templates, ...attribute_mappings].map(({ target_field }) => target_field),
      // An attribute that the channel has not named goes by its id
      ...attributes.flatMap(({ id }) => (mapped.has(id) ? [] : [id]))
    ]),
    fills: fillsOf(channel, assets, trees)
  };
};

/**
 * Tells which attributes that its format requires a target of the channel has no source for. What
 * the channel has is read once, and only for a format that has attributes of its own.
 */
export const missingSourcesOf = (db: DatabaseAdapter, channel: ChannelDb) => {
  let loaded: ReturnType<typeof loadContext> | undefined;
  return async ({ format, output_template: template }: Target): Promise<string[]> => {
    if (!hasSetAttributes(format)) return [];
    loaded ??= loadContext(db, channel);

    return missingAttributes({ format, template, ...(await loaded) }) ?? [];
  };
};

/**
 * Of the attributes the channel has no source for now, those that no row of a release has either. A
 * release froze its rows, so it can hold what the channel has lost since.
 */
export const missingInRows = (
  target: DeliveryTargetDb,
  rows: ExportedEntity[],
  missing: readonly string[]
) => {
  if (rows.length === 0) return [];
  const { rejections } = checkDelivery(rows, target);
  return missing.filter(name => {
    const lacking = rejections.filter(
      ({ field, reason }) => field === name && reason.code === 'required'
    );
    return new Set(lacking.map(({ entity_id }) => entity_id)).size === rows.length;
  });
};

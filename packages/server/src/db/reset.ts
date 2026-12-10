import { rm } from 'node:fs/promises';
import postgres from 'postgres';
import type { DbConfig } from '../config';

/** Deletes all data. Only this application's tables are dropped on PostgreSQL. */
export const resetDatabase = async (config: DbConfig) => {
  if (config.driver === 'sqlite') {
    for (const suffix of ['', '-wal', '-shm']) {
      await rm(`${config.path}${suffix}`, { force: true });
    }
    return;
  }

  const sql = postgres(config.url, { onnotice: () => {} });
  try {
    await sql`
      DROP TABLE IF EXISTS
        requirement, completeness,
        entity_relation, relation_type,
        entity_category, category, category_tree, catalog_entity,
        external_identifier,
        channel_category_tree, channel_locale, channel, catalog, locale,
        entity_resolved, entity_change, audit_event, value_change, change_set, change_counter, value_candidate,
        entity, variant_level_attribute, variant_level, variant_definition, family_group, entity_type_group, family, entity_type, attribute_group_member,
        attribute, attribute_group, member_grant_attribute_group, member_grant_locale, member_grant_catalog, member_grant, role_capability, role, workspace,
        api_token, job_run, job_schedule, job_server, auth_throttle, auth_security_event, auth_refresh_session, app_user, schema_migrations
    `;
  } finally {
    await sql.end();
  }
};

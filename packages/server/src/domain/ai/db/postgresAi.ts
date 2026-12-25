import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  AiClassificationDb,
  AiClassificationQuery,
  AiConfigDb,
  AiDatabase,
  AiProposalDb,
  AiProposalKey,
  AiProposalQuery,
  AiAltProposalDb,
  AiDefaultAltProposalDb,
  AiTagProposalDb,
  AiTagProposalQuery
} from './aiDatabase';

export class PostgresAiDatabase extends PostgresDatabaseBase implements AiDatabase {
  // sql.json(null) sends SQL NULL; the columns are NOT NULL and expect a JSON null
  private json(value: unknown) {
    return this.sql`${JSON.stringify(value ?? null)}::text::jsonb`;
  }

  async getConfig(workspaceId: string) {
    const rows = await this.sql<AiConfigDb[]>`
      SELECT * FROM workspace_ai_config WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async saveConfig(config: AiConfigDb) {
    await this.sql`
      INSERT INTO workspace_ai_config (workspace_id, enabled, provider, api_key_enc, base_url,
        model, temperature, system_prompt, anomaly_check, anomaly_check_max_records, updated_at)
      VALUES (${config.workspace_id}, ${config.enabled}, ${config.provider},
        ${config.api_key_enc}, ${config.base_url}, ${config.model}, ${config.temperature},
        ${config.system_prompt}, ${config.anomaly_check}, ${config.anomaly_check_max_records},
        ${config.updated_at})
      ON CONFLICT (workspace_id) DO UPDATE SET enabled = excluded.enabled,
        provider = excluded.provider, api_key_enc = excluded.api_key_enc,
        base_url = excluded.base_url, model = excluded.model,
        temperature = excluded.temperature, system_prompt = excluded.system_prompt,
        anomaly_check = excluded.anomaly_check,
        anomaly_check_max_records = excluded.anomaly_check_max_records,
        updated_at = excluded.updated_at
    `.catch(normalizePostgresError);
  }

  async insertProposal(proposal: AiProposalDb) {
    await this.sql`
      INSERT INTO ai_proposal (id, workspace_id, entity_id, attribute_id, locale, catalog, channel,
        provider, model, value, input, base_value, status, requested_by, created_at,
        decided_by, decided_at, source_asset_id, source_name, source_evidence)
      VALUES (${proposal.id}, ${proposal.workspace_id}, ${proposal.entity_id},
        ${proposal.attribute_id}, ${proposal.locale}, ${proposal.catalog}, ${proposal.channel},
        ${proposal.provider},
        ${proposal.model}, ${this.json(proposal.value)}, ${this.json(proposal.input)},
        ${this.json(proposal.base_value)}, ${proposal.status}, ${proposal.requested_by},
        ${proposal.created_at}, ${proposal.decided_by}, ${proposal.decided_at},
        ${proposal.source_asset_id}, ${proposal.source_name}, ${proposal.source_evidence})
    `.catch(normalizePostgresError);
  }

  async getProposal(workspaceId: string, id: string) {
    const rows = await this.sql<AiProposalDb[]>`
      SELECT * FROM ai_proposal WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async latestProposal(key: AiProposalKey) {
    const rows = await this.sql<AiProposalDb[]>`
      SELECT * FROM ai_proposal
      WHERE workspace_id = ${key.workspace_id} AND entity_id = ${key.entity_id}
        AND attribute_id = ${key.attribute_id} AND locale = ${key.locale}
        AND catalog = ${key.catalog} AND channel = ${key.channel} AND provider = ${key.provider}
      ORDER BY status = 'proposed' DESC, created_at DESC, id DESC LIMIT 1
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listProposals(workspaceId: string, query: AiProposalQuery) {
    const rows = await this.sql<AiProposalDb[]>`
      SELECT * FROM ai_proposal
      WHERE workspace_id = ${workspaceId} AND status = ${query.status}
        ${query.entity_id === undefined ? this.sql`` : this.sql`AND entity_id = ${query.entity_id}`}
        ${
          query.attribute_id === undefined
            ? this.sql``
            : this.sql`AND attribute_id = ${query.attribute_id}`
        }
        ${
          query.before
            ? this.sql`AND (created_at, id) < (${query.before.created_at}, ${query.before.id})`
            : this.sql``
        }
      ORDER BY created_at DESC, id DESC LIMIT ${query.limit}
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async listOpenProposalEntityIds(
    workspaceId: string,
    value: Omit<AiProposalKey, 'workspace_id' | 'entity_id' | 'provider'>,
    entityIds: readonly string[]
  ) {
    if (entityIds.length === 0) return [];
    const rows = await this.sql<{ entity_id: string }[]>`
      SELECT DISTINCT entity_id FROM ai_proposal
      WHERE workspace_id = ${workspaceId} AND status = 'proposed'
        AND attribute_id = ${value.attribute_id} AND locale = ${value.locale}
        AND catalog = ${value.catalog} AND channel = ${value.channel}
        AND entity_id IN ${this.sql(entityIds)}
    `.catch(normalizePostgresError);
    return rows.map(row => row.entity_id);
  }

  async closeProposal(
    workspaceId: string,
    id: string,
    status: Exclude<AiProposalDb['status'], 'proposed'>,
    decidedBy: string | null,
    at: Date
  ) {
    const result = await this.sql`
      UPDATE ai_proposal SET status = ${status}, decided_by = ${decidedBy}, decided_at = ${at}
      WHERE workspace_id = ${workspaceId} AND id = ${id} AND status = 'proposed'
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async moveProposals(workspaceId: string, fromEntity: string, toEntity: string, at: Date) {
    await this.sql`
      UPDATE ai_proposal SET status = 'replaced', decided_at = ${at}
      WHERE workspace_id = ${workspaceId} AND entity_id = ${fromEntity} AND status = 'proposed'
        AND EXISTS (
          SELECT 1 FROM ai_proposal kept
          WHERE kept.workspace_id = ai_proposal.workspace_id AND kept.entity_id = ${toEntity}
            AND kept.attribute_id = ai_proposal.attribute_id AND kept.locale = ai_proposal.locale
            AND kept.catalog = ai_proposal.catalog AND kept.channel = ai_proposal.channel
            AND kept.provider = ai_proposal.provider
            AND kept.status = 'proposed')
    `.catch(normalizePostgresError);
    await this.sql`
      UPDATE ai_proposal SET entity_id = ${toEntity}
      WHERE workspace_id = ${workspaceId} AND entity_id = ${fromEntity}
    `.catch(normalizePostgresError);
    await this.sql`
      UPDATE ai_classification SET status = 'replaced', decided_at = ${at}
      WHERE workspace_id = ${workspaceId} AND entity_id = ${fromEntity} AND status = 'proposed'
        AND EXISTS (
          SELECT 1 FROM ai_classification kept
          WHERE kept.workspace_id = ai_classification.workspace_id
            AND kept.entity_id = ${toEntity} AND kept.kind = ai_classification.kind
            AND kept.tree_code = ai_classification.tree_code
            AND kept.provider = ai_classification.provider
            AND coalesce(kept.category_id, kept.family_id)
              = coalesce(ai_classification.category_id, ai_classification.family_id)
            AND kept.status = 'proposed')
    `.catch(normalizePostgresError);
    await this.sql`
      UPDATE ai_classification SET entity_id = ${toEntity}
      WHERE workspace_id = ${workspaceId} AND entity_id = ${fromEntity}
    `.catch(normalizePostgresError);
  }

  async moveProposalSources(workspaceId: string, fromAsset: string, toAsset: string) {
    await this.sql`
      UPDATE ai_proposal SET source_asset_id = ${toAsset}
      WHERE workspace_id = ${workspaceId} AND source_asset_id = ${fromAsset}
    `.catch(normalizePostgresError);
  }

  async insertTagProposal(proposal: AiTagProposalDb) {
    await this.sql`
      INSERT INTO ai_tag_proposal (id, workspace_id, asset_id, tag, provider, model, input,
        status, requested_by, created_at, decided_by, decided_at)
      VALUES (${proposal.id}, ${proposal.workspace_id}, ${proposal.asset_id}, ${proposal.tag},
        ${proposal.provider}, ${proposal.model}, ${this.json(proposal.input)}, ${proposal.status},
        ${proposal.requested_by}, ${proposal.created_at}, ${proposal.decided_by},
        ${proposal.decided_at})
    `.catch(normalizePostgresError);
  }

  async getTagProposal(workspaceId: string, id: string) {
    const rows = await this.sql<AiTagProposalDb[]>`
      SELECT * FROM ai_tag_proposal WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listTagProposals(workspaceId: string, query: AiTagProposalQuery) {
    const rows = await this.sql<AiTagProposalDb[]>`
      SELECT * FROM ai_tag_proposal
      WHERE workspace_id = ${workspaceId} AND status = ${query.status}
        ${query.asset_id === undefined ? this.sql`` : this.sql`AND asset_id = ${query.asset_id}`}
        ${
          query.before
            ? this.sql`AND (created_at, id) < (${query.before.created_at}, ${query.before.id})`
            : this.sql``
        }
      ORDER BY created_at DESC, id DESC LIMIT ${query.limit}
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async closeTagProposal(
    workspaceId: string,
    id: string,
    status: Exclude<AiTagProposalDb['status'], 'proposed'>,
    decidedBy: string | null,
    at: Date
  ) {
    const result = await this.sql`
      UPDATE ai_tag_proposal SET status = ${status}, decided_by = ${decidedBy}, decided_at = ${at}
      WHERE workspace_id = ${workspaceId} AND id = ${id} AND status = 'proposed'
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async countOpenTagProposals(workspaceId: string) {
    const rows = await this.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM ai_tag_proposal
      WHERE workspace_id = ${workspaceId} AND status = 'proposed'
    `.catch(normalizePostgresError);
    return rows[0]?.count ?? 0;
  }

  async insertAltProposal(proposal: AiAltProposalDb) {
    await this.sql`
      INSERT INTO ai_alt_proposal (id, workspace_id, link_id, locale, text, provider, model, input,
        status, requested_by, created_at, decided_by, decided_at)
      VALUES (${proposal.id}, ${proposal.workspace_id}, ${proposal.link_id}, ${proposal.locale},
        ${proposal.text}, ${proposal.provider}, ${proposal.model}, ${this.json(proposal.input)},
        ${proposal.status}, ${proposal.requested_by}, ${proposal.created_at},
        ${proposal.decided_by}, ${proposal.decided_at})
    `.catch(normalizePostgresError);
  }

  async getAltProposal(workspaceId: string, id: string) {
    const rows = await this.sql<AiAltProposalDb[]>`
      SELECT * FROM ai_alt_proposal WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listOpenAltProposals(workspaceId: string, linkIds: readonly string[]) {
    if (linkIds.length === 0) return [];
    const rows = await this.sql<AiAltProposalDb[]>`
      SELECT * FROM ai_alt_proposal
      WHERE workspace_id = ${workspaceId} AND status = 'proposed'
        AND link_id IN ${this.sql(linkIds)}
      ORDER BY created_at DESC, id DESC
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async closeAltProposal(
    workspaceId: string,
    id: string,
    status: Exclude<AiAltProposalDb['status'], 'proposed'>,
    decidedBy: string | null,
    at: Date
  ) {
    const result = await this.sql`
      UPDATE ai_alt_proposal SET status = ${status}, decided_by = ${decidedBy}, decided_at = ${at}
      WHERE workspace_id = ${workspaceId} AND id = ${id} AND status = 'proposed'
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async insertDefaultAltProposal(proposal: AiDefaultAltProposalDb) {
    await this.sql`
      INSERT INTO ai_default_alt_proposal (id, workspace_id, asset_id, locale, text, provider, model, input,
        status, requested_by, created_at, decided_by, decided_at)
      VALUES (${proposal.id}, ${proposal.workspace_id}, ${proposal.asset_id}, ${proposal.locale},
        ${proposal.text}, ${proposal.provider}, ${proposal.model}, ${this.json(proposal.input)},
        ${proposal.status}, ${proposal.requested_by}, ${proposal.created_at},
        ${proposal.decided_by}, ${proposal.decided_at})
    `.catch(normalizePostgresError);
  }

  async getDefaultAltProposal(workspaceId: string, id: string) {
    const rows = await this.sql<AiDefaultAltProposalDb[]>`
      SELECT * FROM ai_default_alt_proposal WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listOpenDefaultAltProposals(workspaceId: string, assetId: string) {
    const rows = await this.sql<AiDefaultAltProposalDb[]>`
      SELECT * FROM ai_default_alt_proposal
      WHERE workspace_id = ${workspaceId} AND status = 'proposed' AND asset_id = ${assetId}
      ORDER BY created_at DESC, id DESC
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async closeDefaultAltProposal(
    workspaceId: string,
    id: string,
    status: Exclude<AiDefaultAltProposalDb['status'], 'proposed'>,
    decidedBy: string | null,
    at: Date
  ) {
    const result = await this.sql`
      UPDATE ai_default_alt_proposal SET status = ${status}, decided_by = ${decidedBy}, decided_at = ${at}
      WHERE workspace_id = ${workspaceId} AND id = ${id} AND status = 'proposed'
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async insertClassification(c: AiClassificationDb) {
    await this.sql`
      INSERT INTO ai_classification (id, workspace_id, entity_id, kind, tree_code, category_id,
        family_id, confidence, reason, provider, model, input, base_family, status,
        requested_by, created_at, decided_by, decided_at)
      VALUES (${c.id}, ${c.workspace_id}, ${c.entity_id}, ${c.kind}, ${c.tree_code},
        ${c.category_id}, ${c.family_id}, ${c.confidence}, ${c.reason}, ${c.provider},
        ${c.model}, ${this.json(c.input)}, ${c.base_family}, ${c.status}, ${c.requested_by},
        ${c.created_at}, ${c.decided_by}, ${c.decided_at})
    `.catch(normalizePostgresError);
  }

  async getClassification(workspaceId: string, id: string) {
    const rows = await this.sql<AiClassificationDb[]>`
      SELECT * FROM ai_classification WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async openClassifications(
    workspaceId: string,
    entityId: string,
    kind: AiClassificationDb['kind'],
    treeCode: string,
    provider: string
  ) {
    const rows = await this.sql<AiClassificationDb[]>`
      SELECT * FROM ai_classification
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId} AND kind = ${kind}
        AND tree_code = ${treeCode} AND provider = ${provider} AND status = 'proposed'
      ORDER BY confidence DESC, id
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async listClassifications(workspaceId: string, query: AiClassificationQuery) {
    const rows = await this.sql<AiClassificationDb[]>`
      SELECT * FROM ai_classification
      WHERE workspace_id = ${workspaceId} AND status = ${query.status}
        ${query.entity_id === undefined ? this.sql`` : this.sql`AND entity_id = ${query.entity_id}`}
        ${query.kind === undefined ? this.sql`` : this.sql`AND kind = ${query.kind}`}
        ${
          query.min_confidence === undefined
            ? this.sql``
            : this.sql`AND confidence >= ${query.min_confidence}`
        }
        ${
          query.before
            ? this.sql`AND (created_at, id) < (${query.before.created_at}, ${query.before.id})`
            : this.sql``
        }
      ORDER BY created_at DESC, id DESC LIMIT ${query.limit}
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async closeClassification(
    workspaceId: string,
    id: string,
    status: Exclude<AiClassificationDb['status'], 'proposed'>,
    decidedBy: string | null,
    at: Date
  ) {
    const result = await this.sql`
      UPDATE ai_classification
      SET status = ${status}, decided_by = ${decidedBy}, decided_at = ${at}
      WHERE workspace_id = ${workspaceId} AND id = ${id} AND status = 'proposed'
    `.catch(normalizePostgresError);
    return result.count === 1;
  }
}

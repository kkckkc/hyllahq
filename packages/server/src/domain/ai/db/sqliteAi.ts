import { SqliteDatabaseBase } from '../../../db/sqliteBase';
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

const mapConfig = (row: Record<string, unknown>): AiConfigDb => ({
  ...(row as unknown as AiConfigDb),
  enabled: row['enabled'] === 1,
  anomaly_check: row['anomaly_check'] === 1,
  updated_at: new Date(row['updated_at'] as string)
});

const mapProposal = (row: Record<string, unknown>): AiProposalDb => ({
  ...(row as unknown as AiProposalDb),
  value: JSON.parse(row['value'] as string),
  input: JSON.parse(row['input'] as string),
  base_value: JSON.parse(row['base_value'] as string),
  created_at: new Date(row['created_at'] as string),
  decided_at: row['decided_at'] === null ? null : new Date(row['decided_at'] as string)
});

const mapTagProposal = (row: Record<string, unknown>): AiTagProposalDb => ({
  ...(row as unknown as AiTagProposalDb),
  input: JSON.parse(row['input'] as string),
  created_at: new Date(row['created_at'] as string),
  decided_at: row['decided_at'] === null ? null : new Date(row['decided_at'] as string)
});

const mapAltProposal = (row: Record<string, unknown>): AiAltProposalDb => ({
  ...(row as unknown as AiAltProposalDb),
  input: JSON.parse(row['input'] as string),
  created_at: new Date(row['created_at'] as string),
  decided_at: row['decided_at'] === null ? null : new Date(row['decided_at'] as string)
});

const mapDefaultAltProposal = (row: Record<string, unknown>): AiDefaultAltProposalDb => ({
  ...(row as unknown as AiDefaultAltProposalDb),
  input: JSON.parse(row['input'] as string),
  created_at: new Date(row['created_at'] as string),
  decided_at: row['decided_at'] === null ? null : new Date(row['decided_at'] as string)
});

const mapClassification = (row: Record<string, unknown>): AiClassificationDb => ({
  ...(row as unknown as AiClassificationDb),
  input: JSON.parse(row['input'] as string),
  created_at: new Date(row['created_at'] as string),
  decided_at: row['decided_at'] === null ? null : new Date(row['decided_at'] as string)
});

export class SqliteAiDatabase extends SqliteDatabaseBase implements AiDatabase {
  async getConfig(workspaceId: string) {
    return this.get(
      'SELECT * FROM workspace_ai_config WHERE workspace_id = ?',
      [workspaceId],
      mapConfig
    );
  }

  async saveConfig(config: AiConfigDb) {
    this.run(
      `INSERT INTO workspace_ai_config (workspace_id, enabled, provider, api_key_enc, base_url,
         model, temperature, system_prompt, anomaly_check, anomaly_check_max_records, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id) DO UPDATE SET enabled = excluded.enabled,
         provider = excluded.provider, api_key_enc = excluded.api_key_enc,
         base_url = excluded.base_url, model = excluded.model,
         temperature = excluded.temperature, system_prompt = excluded.system_prompt,
         anomaly_check = excluded.anomaly_check,
         anomaly_check_max_records = excluded.anomaly_check_max_records,
         updated_at = excluded.updated_at`,
      [
        config.workspace_id,
        config.enabled ? 1 : 0,
        config.provider,
        config.api_key_enc,
        config.base_url,
        config.model,
        config.temperature,
        config.system_prompt,
        config.anomaly_check ? 1 : 0,
        config.anomaly_check_max_records,
        config.updated_at.toISOString()
      ]
    );
  }

  async insertProposal(proposal: AiProposalDb) {
    this.run(
      `INSERT INTO ai_proposal (id, workspace_id, entity_id, attribute_id, locale, catalog, channel,
         provider, model, value, input, base_value, status, requested_by, created_at,
         decided_by, decided_at, source_asset_id, source_name, source_evidence)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        proposal.id,
        proposal.workspace_id,
        proposal.entity_id,
        proposal.attribute_id,
        proposal.locale,
        proposal.catalog,
        proposal.channel,
        proposal.provider,
        proposal.model,
        JSON.stringify(proposal.value),
        JSON.stringify(proposal.input),
        JSON.stringify(proposal.base_value),
        proposal.status,
        proposal.requested_by,
        proposal.created_at.toISOString(),
        proposal.decided_by,
        proposal.decided_at?.toISOString() ?? null,
        proposal.source_asset_id,
        proposal.source_name,
        proposal.source_evidence
      ]
    );
  }

  async getProposal(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM ai_proposal WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapProposal
    );
  }

  async latestProposal(key: AiProposalKey) {
    return this.get(
      `SELECT * FROM ai_proposal
       WHERE workspace_id = ? AND entity_id = ? AND attribute_id = ? AND locale = ?
         AND catalog = ? AND channel = ? AND provider = ?
       ORDER BY status = 'proposed' DESC, created_at DESC, id DESC LIMIT 1`,
      [
        key.workspace_id,
        key.entity_id,
        key.attribute_id,
        key.locale,
        key.catalog,
        key.channel,
        key.provider
      ],
      mapProposal
    );
  }

  async listProposals(workspaceId: string, query: AiProposalQuery) {
    const conditions = ['workspace_id = ?', 'status = ?'];
    const params: unknown[] = [workspaceId, query.status];
    if (query.entity_id !== undefined) {
      conditions.push('entity_id = ?');
      params.push(query.entity_id);
    }
    if (query.attribute_id !== undefined) {
      conditions.push('attribute_id = ?');
      params.push(query.attribute_id);
    }
    if (query.before) {
      conditions.push('(created_at, id) < (?, ?)');
      params.push(query.before.created_at.toISOString(), query.before.id);
    }
    return this.all(
      `SELECT * FROM ai_proposal WHERE ${conditions.join(' AND ')}
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [...params, query.limit],
      mapProposal
    );
  }

  async listOpenProposalEntityIds(
    workspaceId: string,
    value: Omit<AiProposalKey, 'workspace_id' | 'entity_id' | 'provider'>,
    entityIds: readonly string[]
  ) {
    if (entityIds.length === 0) return [];
    return this.all(
      `SELECT DISTINCT entity_id FROM ai_proposal
       WHERE workspace_id = ? AND status = 'proposed' AND attribute_id = ? AND locale = ?
         AND catalog = ? AND channel = ? AND entity_id IN (${entityIds.map(() => '?').join(', ')})`,
      [workspaceId, value.attribute_id, value.locale, value.catalog, value.channel, ...entityIds],
      row => String(row['entity_id'])
    );
  }

  async closeProposal(
    workspaceId: string,
    id: string,
    status: Exclude<AiProposalDb['status'], 'proposed'>,
    decidedBy: string | null,
    at: Date
  ) {
    return (
      this.run(
        `UPDATE ai_proposal SET status = ?, decided_by = ?, decided_at = ?
         WHERE workspace_id = ? AND id = ? AND status = 'proposed'`,
        [status, decidedBy, at.toISOString(), workspaceId, id]
      ).changes === 1
    );
  }

  async moveProposals(workspaceId: string, fromEntity: string, toEntity: string, at: Date) {
    this.run(
      `UPDATE ai_proposal SET status = 'replaced', decided_at = ?
       WHERE workspace_id = ? AND entity_id = ? AND status = 'proposed' AND EXISTS (
         SELECT 1 FROM ai_proposal kept
         WHERE kept.workspace_id = ai_proposal.workspace_id AND kept.entity_id = ?
           AND kept.attribute_id = ai_proposal.attribute_id AND kept.locale = ai_proposal.locale
           AND kept.catalog = ai_proposal.catalog AND kept.channel = ai_proposal.channel
           AND kept.provider = ai_proposal.provider
           AND kept.status = 'proposed')`,
      [at.toISOString(), workspaceId, fromEntity, toEntity]
    );
    this.run('UPDATE ai_proposal SET entity_id = ? WHERE workspace_id = ? AND entity_id = ?', [
      toEntity,
      workspaceId,
      fromEntity
    ]);
    this.run(
      `UPDATE ai_classification SET status = 'replaced', decided_at = ?
       WHERE workspace_id = ? AND entity_id = ? AND status = 'proposed' AND EXISTS (
         SELECT 1 FROM ai_classification kept
         WHERE kept.workspace_id = ai_classification.workspace_id AND kept.entity_id = ?
           AND kept.kind = ai_classification.kind AND kept.tree_code = ai_classification.tree_code
           AND kept.provider = ai_classification.provider
           AND coalesce(kept.category_id, kept.family_id)
             = coalesce(ai_classification.category_id, ai_classification.family_id)
           AND kept.status = 'proposed')`,
      [at.toISOString(), workspaceId, fromEntity, toEntity]
    );
    this.run(
      'UPDATE ai_classification SET entity_id = ? WHERE workspace_id = ? AND entity_id = ?',
      [toEntity, workspaceId, fromEntity]
    );
  }

  async moveProposalSources(workspaceId: string, fromAsset: string, toAsset: string) {
    this.run(
      'UPDATE ai_proposal SET source_asset_id = ? WHERE workspace_id = ? AND source_asset_id = ?',
      [toAsset, workspaceId, fromAsset]
    );
  }

  async insertTagProposal(proposal: AiTagProposalDb) {
    this.run(
      `INSERT INTO ai_tag_proposal (id, workspace_id, asset_id, tag, provider, model, input,
         status, requested_by, created_at, decided_by, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        proposal.id,
        proposal.workspace_id,
        proposal.asset_id,
        proposal.tag,
        proposal.provider,
        proposal.model,
        JSON.stringify(proposal.input ?? null),
        proposal.status,
        proposal.requested_by,
        proposal.created_at.toISOString(),
        proposal.decided_by,
        proposal.decided_at?.toISOString() ?? null
      ]
    );
  }

  async getTagProposal(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM ai_tag_proposal WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapTagProposal
    );
  }

  async listTagProposals(workspaceId: string, query: AiTagProposalQuery) {
    const conditions = ['workspace_id = ?', 'status = ?'];
    const params: unknown[] = [workspaceId, query.status];
    if (query.asset_id !== undefined) {
      conditions.push('asset_id = ?');
      params.push(query.asset_id);
    }
    if (query.before) {
      conditions.push('(created_at, id) < (?, ?)');
      params.push(query.before.created_at.toISOString(), query.before.id);
    }
    return this.all(
      `SELECT * FROM ai_tag_proposal WHERE ${conditions.join(' AND ')}
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [...params, query.limit],
      mapTagProposal
    );
  }

  async closeTagProposal(
    workspaceId: string,
    id: string,
    status: Exclude<AiTagProposalDb['status'], 'proposed'>,
    decidedBy: string | null,
    at: Date
  ) {
    return (
      this.run(
        `UPDATE ai_tag_proposal SET status = ?, decided_by = ?, decided_at = ?
         WHERE workspace_id = ? AND id = ? AND status = 'proposed'`,
        [status, decidedBy, at.toISOString(), workspaceId, id]
      ).changes === 1
    );
  }

  async countOpenTagProposals(workspaceId: string) {
    const count = this.get(
      `SELECT count(*) AS count FROM ai_tag_proposal
       WHERE workspace_id = ? AND status = 'proposed'`,
      [workspaceId],
      row => Number(row['count'])
    );
    return count ?? 0;
  }

  async insertAltProposal(proposal: AiAltProposalDb) {
    this.run(
      `INSERT INTO ai_alt_proposal (id, workspace_id, link_id, locale, text, provider, model, input,
         status, requested_by, created_at, decided_by, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        proposal.id,
        proposal.workspace_id,
        proposal.link_id,
        proposal.locale,
        proposal.text,
        proposal.provider,
        proposal.model,
        JSON.stringify(proposal.input ?? null),
        proposal.status,
        proposal.requested_by,
        proposal.created_at.toISOString(),
        proposal.decided_by,
        proposal.decided_at?.toISOString() ?? null
      ]
    );
  }

  async getAltProposal(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM ai_alt_proposal WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapAltProposal
    );
  }

  async listOpenAltProposals(workspaceId: string, linkIds: readonly string[]) {
    if (linkIds.length === 0) return [];
    return this.all(
      `SELECT * FROM ai_alt_proposal
       WHERE workspace_id = ? AND status = 'proposed' AND link_id IN (${linkIds.map(() => '?').join(', ')})
       ORDER BY created_at DESC, id DESC`,
      [workspaceId, ...linkIds],
      mapAltProposal
    );
  }

  async closeAltProposal(
    workspaceId: string,
    id: string,
    status: Exclude<AiAltProposalDb['status'], 'proposed'>,
    decidedBy: string | null,
    at: Date
  ) {
    return (
      this.run(
        `UPDATE ai_alt_proposal SET status = ?, decided_by = ?, decided_at = ?
         WHERE workspace_id = ? AND id = ? AND status = 'proposed'`,
        [status, decidedBy, at.toISOString(), workspaceId, id]
      ).changes === 1
    );
  }

  async insertDefaultAltProposal(proposal: AiDefaultAltProposalDb) {
    this.run(
      `INSERT INTO ai_default_alt_proposal (id, workspace_id, asset_id, locale, text, provider, model, input,
         status, requested_by, created_at, decided_by, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        proposal.id,
        proposal.workspace_id,
        proposal.asset_id,
        proposal.locale,
        proposal.text,
        proposal.provider,
        proposal.model,
        JSON.stringify(proposal.input ?? null),
        proposal.status,
        proposal.requested_by,
        proposal.created_at.toISOString(),
        proposal.decided_by,
        proposal.decided_at?.toISOString() ?? null
      ]
    );
  }

  async getDefaultAltProposal(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM ai_default_alt_proposal WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapDefaultAltProposal
    );
  }

  async listOpenDefaultAltProposals(workspaceId: string, assetId: string) {
    return this.all(
      `SELECT * FROM ai_default_alt_proposal
       WHERE workspace_id = ? AND status = 'proposed' AND asset_id = ?
       ORDER BY created_at DESC, id DESC`,
      [workspaceId, assetId],
      mapDefaultAltProposal
    );
  }

  async closeDefaultAltProposal(
    workspaceId: string,
    id: string,
    status: Exclude<AiDefaultAltProposalDb['status'], 'proposed'>,
    decidedBy: string | null,
    at: Date
  ) {
    return (
      this.run(
        `UPDATE ai_default_alt_proposal SET status = ?, decided_by = ?, decided_at = ?
         WHERE workspace_id = ? AND id = ? AND status = 'proposed'`,
        [status, decidedBy, at.toISOString(), workspaceId, id]
      ).changes === 1
    );
  }

  async insertClassification(classification: AiClassificationDb) {
    this.run(
      `INSERT INTO ai_classification (id, workspace_id, entity_id, kind, tree_code, category_id,
         family_id, confidence, reason, provider, model, input, base_family, status, requested_by,
         created_at, decided_by, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        classification.id,
        classification.workspace_id,
        classification.entity_id,
        classification.kind,
        classification.tree_code,
        classification.category_id,
        classification.family_id,
        classification.confidence,
        classification.reason,
        classification.provider,
        classification.model,
        JSON.stringify(classification.input ?? null),
        classification.base_family,
        classification.status,
        classification.requested_by,
        classification.created_at.toISOString(),
        classification.decided_by,
        classification.decided_at?.toISOString() ?? null
      ]
    );
  }

  async getClassification(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM ai_classification WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapClassification
    );
  }

  async openClassifications(
    workspaceId: string,
    entityId: string,
    kind: AiClassificationDb['kind'],
    treeCode: string,
    provider: string
  ) {
    return this.all(
      `SELECT * FROM ai_classification
       WHERE workspace_id = ? AND entity_id = ? AND kind = ? AND tree_code = ? AND provider = ?
         AND status = 'proposed'
       ORDER BY confidence DESC, id`,
      [workspaceId, entityId, kind, treeCode, provider],
      mapClassification
    );
  }

  async listClassifications(workspaceId: string, query: AiClassificationQuery) {
    const conditions = ['workspace_id = ?', 'status = ?'];
    const params: unknown[] = [workspaceId, query.status];
    if (query.entity_id !== undefined) {
      conditions.push('entity_id = ?');
      params.push(query.entity_id);
    }
    if (query.kind !== undefined) {
      conditions.push('kind = ?');
      params.push(query.kind);
    }
    if (query.min_confidence !== undefined) {
      conditions.push('confidence >= ?');
      params.push(query.min_confidence);
    }
    if (query.before) {
      conditions.push('(created_at, id) < (?, ?)');
      params.push(query.before.created_at.toISOString(), query.before.id);
    }
    return this.all(
      `SELECT * FROM ai_classification WHERE ${conditions.join(' AND ')}
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [...params, query.limit],
      mapClassification
    );
  }

  async closeClassification(
    workspaceId: string,
    id: string,
    status: Exclude<AiClassificationDb['status'], 'proposed'>,
    decidedBy: string | null,
    at: Date
  ) {
    return (
      this.run(
        `UPDATE ai_classification SET status = ?, decided_by = ?, decided_at = ?
         WHERE workspace_id = ? AND id = ? AND status = 'proposed'`,
        [status, decidedBy, at.toISOString(), workspaceId, id]
      ).changes === 1
    );
  }
}

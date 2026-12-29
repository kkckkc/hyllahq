/**
 * That the conditions of a channel keep a record from being sent: its product is of a type with
 * conditions and not among those that meet them. False for a channel without conditions, which is
 * told first. `workspace`, `channel` and `record` are columns of the surrounding query, or `?`.
 */
export const leftOutSql = (workspace: string, channel: string, record: string) => `EXISTS (
  SELECT 1 FROM channel lo_channel
  WHERE lo_channel.workspace_id = ${workspace} AND lo_channel.code = ${channel}
    AND lo_channel.criteria IS NOT NULL
    AND EXISTS (
      WITH RECURSIVE lo_up(id, parent_id, entity_type_id) AS (
        SELECT lo_record.id, lo_record.parent_id, lo_record.entity_type_id FROM entity lo_record
          WHERE lo_record.workspace_id = lo_channel.workspace_id AND lo_record.id = ${record}
        UNION ALL SELECT lo_parent.id, lo_parent.parent_id, lo_parent.entity_type_id
          FROM lo_up CROSS JOIN entity lo_parent
          WHERE lo_parent.workspace_id = lo_channel.workspace_id AND lo_parent.id = lo_up.parent_id)
      SELECT 1 FROM lo_up
      WHERE lo_up.parent_id IS NULL
        AND lo_up.entity_type_id IN (
          SELECT json_extract(lo_type.value, '$.entity_type_id') FROM json_each(lo_channel.criteria) lo_type)
        AND NOT EXISTS (SELECT 1 FROM channel_product lo_product
          WHERE lo_product.workspace_id = lo_channel.workspace_id
            AND lo_product.channel_code = lo_channel.code AND lo_product.entity_id = lo_up.id)))`;

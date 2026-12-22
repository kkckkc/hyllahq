-- Google Merchant API delivery (#391): a delivery target can push products to Merchant Center.
ALTER TABLE delivery_target DROP CONSTRAINT delivery_target_method_check;
ALTER TABLE delivery_target
  ADD CONSTRAINT delivery_target_method_check
  CHECK (method IN ('file', 'http', 's3', 'sftp', 'amazon', 'google_merchant'));
ALTER TABLE delivery_target DROP CONSTRAINT delivery_target_format_check;
ALTER TABLE delivery_target
  ADD CONSTRAINT delivery_target_format_check
  CHECK (format IN
    ('json', 'csv', 'google_xml', 'openai_jsonl', 'bmecat_xml', 'gdsn_xml', 'amazon_listings',
     'google_merchant'));
ALTER TABLE delivery_target ADD COLUMN merchant JSONB;

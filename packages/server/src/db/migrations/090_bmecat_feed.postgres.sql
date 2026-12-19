-- AI shopping agent feeds (#299): a delivery target can produce a BMEcat catalog.
ALTER TABLE delivery_target DROP CONSTRAINT delivery_target_format_check;
ALTER TABLE delivery_target
  ADD CONSTRAINT delivery_target_format_check
  CHECK (format IN ('json', 'csv', 'google_xml', 'openai_jsonl', 'bmecat_xml'));

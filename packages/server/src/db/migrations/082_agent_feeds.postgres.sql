-- AI shopping agent feeds (#46): a delivery target can produce an OpenAI product feed.
ALTER TABLE delivery_target DROP CONSTRAINT delivery_target_format_check;
ALTER TABLE delivery_target
  ADD CONSTRAINT delivery_target_format_check
  CHECK (format IN ('json', 'csv', 'google_xml', 'openai_jsonl'));

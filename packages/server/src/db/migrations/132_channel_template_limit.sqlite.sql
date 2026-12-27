-- The most a templated field of a channel can hold, as JSON; null without a limit (#673).
ALTER TABLE channel_template ADD COLUMN result_limit TEXT;

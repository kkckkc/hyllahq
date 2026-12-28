-- The delivery that sent a listing last, so that what Amazon finds later shows in its report (#699). No
-- key to the run, which is purged before the listing is gone.
ALTER TABLE amazon_item ADD COLUMN run_id TEXT;

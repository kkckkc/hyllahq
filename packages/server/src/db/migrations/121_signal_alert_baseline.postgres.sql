-- Alerts on a relative change (#570). The value a record had before the change that put it in the
-- problem, which it has to come back to; NULL when it is not in the problem or the rule is absolute.
ALTER TABLE signal_alert_state ADD COLUMN baseline DOUBLE PRECISION;

-- A target that is sent only changes can be sent everything at set times too (#725). This is whether
-- such a delivery came due while another was underway, so that it is still to be sent.
ALTER TABLE live_delivery ADD COLUMN full_due BOOLEAN NOT NULL DEFAULT FALSE;

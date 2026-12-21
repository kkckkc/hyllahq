-- Workspace environment tag and avatar colour (#380). Both are optional; without a colour the
-- avatar gets one from the workspace id.
ALTER TABLE workspace ADD COLUMN environment TEXT CHECK (environment IN ('production', 'staging', 'demo'));
ALTER TABLE workspace ADD COLUMN avatar_colour TEXT CHECK (avatar_colour IN ('red', 'orange', 'amber', 'green', 'teal', 'blue', 'purple', 'pink'));

-- Routines have no account-wide switch: an active routine runs on its schedule. Whoever had the switch
-- off keeps them stopped: their active routines become paused, to resume one by one on the Routines page.
UPDATE assistant_routines SET status = 'paused', updated_at = CURRENT_TIMESTAMP
WHERE status = 'active' AND user_id IN (
  SELECT user_id FROM preferences
  WHERE key = 'hub.settings' AND deleted_at IS NULL AND jsonb_typeof(value) = 'object'
    AND value #>> '{routines,enabled}' = 'false'
);

UPDATE preferences SET value = value - 'routines', updated_at = CURRENT_TIMESTAMP
WHERE key = 'hub.settings' AND jsonb_typeof(value) = 'object' AND value ? 'routines';

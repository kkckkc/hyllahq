-- Interface language, time zone and number and date format of each user (#291). NULL until the web
-- app has seen the user, and then filled in from the browser.
ALTER TABLE app_user ADD COLUMN ui_language TEXT;
ALTER TABLE app_user ADD COLUMN time_zone TEXT;
ALTER TABLE app_user ADD COLUMN format_locale TEXT;

-- JSON: what a notification is about, so that it is worded in the reader's language. NULL for the
-- ones made before, which keep their stored title and body.
ALTER TABLE notification ADD COLUMN params TEXT;

-- Marketing attribution from the site's forms and the sign-up page (JSON: first and last visit with UTM tags,
-- ad click id, referrer, landing page). Read by the owner's CRM through the hub feed.
ALTER TABLE inquiries ADD COLUMN attribution TEXT;
ALTER TABLE families ADD COLUMN attribution TEXT;

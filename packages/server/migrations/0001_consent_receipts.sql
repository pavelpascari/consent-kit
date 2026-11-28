-- consent-kit: consent receipts, the proof of each decision a visitor makes in the banner.
-- Apply with `wrangler d1 migrations apply <DATABASE>`; @consent-kit/server writes rows here.
--
-- One row per receipt. A row holds no personal data beyond subject_hash, which is
-- HMAC-SHA-256(key, consentId) in lowercase hex: the consentId itself, the IP address, the user
-- agent, the request headers, the URL and the raw body are never stored.
--
-- Append-only: rows are inserted and never changed (the trigger below refuses every UPDATE).
-- Deleting is reserved for retention (old rows, by received_at) and for erasure requests (one
-- subject, by subject_hash); each has an index.
CREATE TABLE consent_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- HMAC-SHA-256 of the browser's consentId with the server's key, lowercase hex.
  subject_hash TEXT NOT NULL CHECK (length(subject_hash) = 64 AND subject_hash NOT GLOB '*[^0-9a-f]*'),
  -- 'first': the visitor's first decision; 'change': a later one (including a withdrawal).
  event TEXT NOT NULL CHECK (event IN ('first', 'change')),
  -- JSON arrays of {"purpose": id, "version": n}, sorted by purpose. Together they hold every
  -- consent purpose of the policy exactly once.
  accepted TEXT NOT NULL CHECK (json_valid(accepted) AND json_type(accepted) = 'array'),
  rejected TEXT NOT NULL CHECK (json_valid(rejected) AND json_type(rejected) = 'array'),
  -- The policy the visitor decided on: policySnapshot(registry).hash, lowercase hex SHA-256.
  policy_hash TEXT NOT NULL CHECK (length(policy_hash) = 64 AND policy_hash NOT GLOB '*[^0-9a-f]*'),
  -- CookieConsent's revision of that policy.
  revision INTEGER NOT NULL CHECK (revision >= 0),
  -- When the browser says the decision was made: ISO 8601 UTC from the visitor's clock. A claim.
  client_timestamp TEXT NOT NULL,
  -- When the server received it: ISO 8601 UTC from the server's clock. The time of record.
  received_at TEXT NOT NULL
) STRICT;

CREATE INDEX consent_receipts_subject_hash ON consent_receipts (subject_hash);
CREATE INDEX consent_receipts_received_at ON consent_receipts (received_at);

CREATE TRIGGER consent_receipts_append_only
BEFORE UPDATE ON consent_receipts
BEGIN
  SELECT RAISE(ABORT, 'consent_receipts is append-only');
END;

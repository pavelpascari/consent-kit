-- consent-kit: data subject requests (access, Art. 15, and erasure, Art. 17 GDPR) received
-- through the site's request form. Apply with `wrangler d1 migrations apply <DATABASE>`;
-- @consent-kit/server writes rows here.
--
-- One row per request. It holds what is needed to answer and to show that the request was
-- answered: the type, the requester's email address (in plain text, to reply to), its keyed
-- hash, the keyed hash of the browser's consent id (the same hash consent_receipts.subject_hash
-- holds, so the two join), the details the requester gave, and the dates. No IP address, user
-- agent or request header is stored.
--
-- The content of a request is fixed once inserted; only its progress may change (confirmation,
-- notification, extension, closing), and a closed request not at all. Both are enforced by the
-- triggers below. Rows are deleted only by retention: closed requests, by closed_at.
CREATE TABLE subject_requests (
  -- 128 random bits, lowercase hex.
  id TEXT PRIMARY KEY CHECK (length(id) = 32 AND id NOT GLOB '*[^0-9a-f]*'),
  type TEXT NOT NULL CHECK (type IN ('access', 'erasure')),
  email TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 254 AND instr(email, '@') > 1),
  -- HMAC-SHA-256 of the lowercased email address, with the receipts' key, lowercase hex.
  email_hash TEXT NOT NULL CHECK (length(email_hash) = 64 AND email_hash NOT GLOB '*[^0-9a-f]*'),
  -- HMAC-SHA-256 of the consentId in the browser's consent cookie, or NULL when it sent none.
  subject_hash TEXT CHECK (subject_hash IS NULL OR (length(subject_hash) = 64 AND subject_hash NOT GLOB '*[^0-9a-f]*')),
  details TEXT CHECK (details IS NULL OR length(details) <= 2000),
  locale TEXT NOT NULL CHECK (length(locale) BETWEEN 2 AND 35),
  -- policySnapshot(registry).hash of the build that received the request.
  policy_hash TEXT NOT NULL CHECK (length(policy_hash) = 64 AND policy_hash NOT GLOB '*[^0-9a-f]*'),
  -- ISO 8601 UTC from the server's clock.
  received_at TEXT NOT NULL,
  -- One calendar month after received_at (Art. 12(3) GDPR).
  due_at TEXT NOT NULL,
  -- Up to two further months, with the reason the requester was given.
  extended_due_at TEXT,
  extension_reason TEXT,
  status TEXT NOT NULL CHECK (status IN ('received', 'confirmed', 'closed')),
  confirmed_at TEXT,
  closed_at TEXT,
  outcome TEXT,
  -- When the email to the controller's mailbox went out; NULL while it has not.
  notified_at TEXT,
  -- When the confirmation email of this request went out, if it did.
  confirmation_sent_at TEXT,
  CHECK ((extended_due_at IS NULL) = (extension_reason IS NULL)),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  CHECK (status <> 'closed' OR outcome IS NOT NULL)
) STRICT;

CREATE INDEX subject_requests_open ON subject_requests (status, due_at);
CREATE INDEX subject_requests_email_hash ON subject_requests (email_hash);
CREATE INDEX subject_requests_closed_at ON subject_requests (closed_at);

CREATE TRIGGER subject_requests_content_fixed
BEFORE UPDATE ON subject_requests
WHEN NEW.id IS NOT OLD.id
  OR NEW.type IS NOT OLD.type
  OR NEW.email IS NOT OLD.email
  OR NEW.email_hash IS NOT OLD.email_hash
  OR NEW.subject_hash IS NOT OLD.subject_hash
  OR NEW.details IS NOT OLD.details
  OR NEW.locale IS NOT OLD.locale
  OR NEW.policy_hash IS NOT OLD.policy_hash
  OR NEW.received_at IS NOT OLD.received_at
  OR NEW.due_at IS NOT OLD.due_at
BEGIN
  SELECT RAISE(ABORT, 'subject_requests: the content of a request cannot be changed');
END;

CREATE TRIGGER subject_requests_closed_fixed
BEFORE UPDATE ON subject_requests
WHEN OLD.status = 'closed'
BEGIN
  SELECT RAISE(ABORT, 'subject_requests: a closed request cannot be changed');
END;

CREATE TRIGGER subject_requests_confirmation_once
BEFORE UPDATE ON subject_requests
WHEN OLD.confirmed_at IS NOT NULL AND NEW.confirmed_at IS NOT OLD.confirmed_at
BEGIN
  SELECT RAISE(ABORT, 'subject_requests: a confirmation cannot be changed');
END;

-- Rate limits of the confirmation emails to requesters: one row per normalised address (keyed
-- hash) and one row "*" for all of them. A send is allowed only when the handler's conditional
-- upsert changes the row (a new window, or room left under the cap), which only one of several
-- concurrent requests can do; the others send nothing.
CREATE TABLE subject_request_confirmation_slots (
  rate_key TEXT PRIMARY KEY CHECK (rate_key = '*' OR (length(rate_key) = 64 AND rate_key NOT GLOB '*[^0-9a-f]*')),
  -- When the current window started, ISO 8601 UTC.
  window_start TEXT NOT NULL,
  -- Emails sent in the current window.
  count INTEGER NOT NULL CHECK (count >= 1)
) STRICT;

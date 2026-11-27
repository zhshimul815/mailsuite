-- MailSuite initial schema (PLAN §14). Timestamps: epoch milliseconds (UTC).
-- One instance = one workspace.

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  setup_completed_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  username TEXT UNIQUE,
  role TEXT NOT NULL DEFAULT 'staff', -- owner | admin | staff
  status TEXT NOT NULL DEFAULT 'active', -- active | invited | disabled
  can_create_mailboxes INTEGER NOT NULL DEFAULT 1,
  booking_enabled INTEGER NOT NULL DEFAULT 1,
  last_login_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT,
  ip TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS otp_codes (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'login', -- login | invite
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_otp_email ON otp_codes(email, purpose);

CREATE TABLE IF NOT EXISTS magic_tokens (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE TABLE IF NOT EXISTS invites (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff',
  token_hash TEXT NOT NULL UNIQUE,
  invited_by TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  accepted_at INTEGER
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  last_used_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cf_connection (
  id TEXT PRIMARY KEY,
  account_id TEXT,
  token_enc TEXT NOT NULL,
  token_last4 TEXT NOT NULL,
  zones_cache TEXT,
  selftest TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS domains (
  id TEXT PRIMARY KEY,
  zone_id TEXT,
  domain TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'setup_pending', -- setup_pending | active | suspended
  routing_enabled INTEGER NOT NULL DEFAULT 0,
  catch_all_mailbox_id TEXT,
  sending_provider_id TEXT,
  dmarc_policy TEXT NOT NULL DEFAULT 'none',
  wizard_step INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS dns_records_managed (
  id TEXT PRIMARY KEY,
  domain_id TEXT NOT NULL REFERENCES domains(id),
  cf_record_id TEXT,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  content TEXT,
  purpose TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sending_providers (
  id TEXT PRIMARY KEY,
  domain_id TEXT NOT NULL REFERENCES domains(id),
  provider TEXT NOT NULL, -- resend | ses | cloudflare
  config_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unverified', -- unverified | verified | failing
  last_error TEXT,
  daily_counter INTEGER NOT NULL DEFAULT 0,
  counter_date TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mailboxes (
  id TEXT PRIMARY KEY,
  domain_id TEXT NOT NULL REFERENCES domains(id),
  local_part TEXT NOT NULL,
  address TEXT NOT NULL UNIQUE,
  display_name TEXT,
  kind TEXT NOT NULL DEFAULT 'personal', -- personal | shared (informational)
  is_catch_all INTEGER NOT NULL DEFAULT 0,
  signature_html TEXT,
  quota_bytes INTEGER NOT NULL DEFAULT 1073741824,
  storage_bytes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active', -- active | archived
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mailboxes_domain ON mailboxes(domain_id);

CREATE TABLE IF NOT EXISTS mailbox_members (
  mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  access TEXT NOT NULL DEFAULT 'full', -- full | read_only
  PRIMARY KEY (mailbox_id, user_id)
);

CREATE TABLE IF NOT EXISTS aliases (
  id TEXT PRIMARY KEY,
  domain_id TEXT NOT NULL REFERENCES domains(id),
  local_part TEXT NOT NULL,
  address TEXT NOT NULL UNIQUE,
  target_mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS threads (
  id TEXT PRIMARY KEY,
  mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
  subject_norm TEXT NOT NULL,
  subject TEXT,
  last_message_at INTEGER NOT NULL DEFAULT 0,
  message_count INTEGER NOT NULL DEFAULT 0,
  unread_count INTEGER NOT NULL DEFAULT 0,
  assignee_id TEXT,
  participants TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_threads_mailbox ON threads(mailbox_id, last_message_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
  thread_id TEXT NOT NULL REFERENCES threads(id),
  folder TEXT NOT NULL DEFAULT 'inbox', -- inbox | sent | drafts | spam | trash | archive | sent-pending
  direction TEXT NOT NULL DEFAULT 'in', -- in | out
  message_id_hdr TEXT,
  in_reply_to TEXT,
  references_json TEXT NOT NULL DEFAULT '[]',
  from_name TEXT,
  from_address TEXT NOT NULL,
  to_json TEXT NOT NULL DEFAULT '[]',
  cc_json TEXT NOT NULL DEFAULT '[]',
  bcc_json TEXT NOT NULL DEFAULT '[]',
  subject TEXT,
  snippet TEXT,
  body_text TEXT,
  body_html TEXT,
  has_attachments INTEGER NOT NULL DEFAULT 0,
  is_starred INTEGER NOT NULL DEFAULT 0,
  is_read INTEGER NOT NULL DEFAULT 0,
  spam_score INTEGER NOT NULL DEFAULT 0,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  r2_raw_key TEXT,
  delivery_status TEXT, -- queued | sent | delivered | bounced | complained | delayed | failed
  send_status TEXT, -- queued | sending | sent | failed
  send_error TEXT,
  received_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_list ON messages(mailbox_id, folder, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, received_at);
CREATE INDEX IF NOT EXISTS idx_messages_from ON messages(mailbox_id, from_address);
CREATE INDEX IF NOT EXISTS idx_messages_hdr ON messages(mailbox_id, message_id_hdr);

CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  subject, from_name, from_address, body_text, content='messages', content_rowid='rowid'
);
CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, subject, from_name, from_address, body_text)
  VALUES (new.rowid, new.subject, new.from_name, new.from_address, substr(new.body_text, 1, 102400));
END;
CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_name, from_address, body_text)
  VALUES ('delete', old.rowid, old.subject, old.from_name, old.from_address, substr(old.body_text, 1, 102400));
END;
CREATE TRIGGER IF NOT EXISTS messages_fts_au AFTER UPDATE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_name, from_address, body_text)
  VALUES ('delete', old.rowid, old.subject, old.from_name, old.from_address, substr(old.body_text, 1, 102400));
  INSERT INTO messages_fts(rowid, subject, from_name, from_address, body_text)
  VALUES (new.rowid, new.subject, new.from_name, new.from_address, substr(new.body_text, 1, 102400));
END;

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id),
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  r2_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attachments_message ON attachments(message_id);

CREATE TABLE IF NOT EXISTS labels (
  id TEXT PRIMARY KEY,
  mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
  name TEXT NOT NULL,
  colour TEXT NOT NULL DEFAULT 'slate',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS message_labels (
  message_id TEXT NOT NULL REFERENCES messages(id),
  label_id TEXT NOT NULL REFERENCES labels(id),
  PRIMARY KEY (message_id, label_id)
);

CREATE TABLE IF NOT EXISTS filters (
  id TEXT PRIMARY KEY,
  mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
  priority INTEGER NOT NULL DEFAULT 100,
  match_json TEXT NOT NULL DEFAULT '{}',
  actions_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS address_rules (
  id TEXT PRIMARY KEY,
  mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
  address TEXT NOT NULL,
  kind TEXT NOT NULL, -- block | allow
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mailbox_counters (
  mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
  folder TEXT NOT NULL,
  unread INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (mailbox_id, folder)
);

CREATE TABLE IF NOT EXISTS thread_presence (
  thread_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'viewing',
  heartbeat_at INTEGER NOT NULL,
  PRIMARY KEY (thread_id, user_id)
);

CREATE TABLE IF NOT EXISTS send_log (
  id TEXT PRIMARY KEY,
  message_id TEXT,
  provider TEXT,
  provider_message_id TEXT,
  status TEXT NOT NULL,
  error TEXT,
  latency_ms INTEGER,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_send_log_at ON send_log(at DESC);

CREATE TABLE IF NOT EXISTS delivery_events (
  id TEXT PRIMARY KEY,
  message_id TEXT,
  provider TEXT,
  provider_message_id TEXT,
  event_type TEXT NOT NULL, -- sent | delivered | bounced | complained | delayed
  detail TEXT,
  recipient TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_delivery_pmid ON delivery_events(provider_message_id);

CREATE TABLE IF NOT EXISTS suppressions (
  id TEXT PRIMARY KEY,
  domain_id TEXT,
  address TEXT NOT NULL,
  reason TEXT NOT NULL, -- hard_bounce | complaint | manual
  created_at INTEGER NOT NULL,
  UNIQUE(domain_id, address)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  endpoint TEXT NOT NULL UNIQUE,
  keys_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS webhooks (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  events TEXT NOT NULL DEFAULT '[]',
  secret_enc TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY,
  webhook_id TEXT NOT NULL REFERENCES webhooks(id),
  event TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS event_types (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 30,
  buffer_before INTEGER NOT NULL DEFAULT 0,
  buffer_after INTEGER NOT NULL DEFAULT 0,
  min_notice_h INTEGER NOT NULL DEFAULT 0,
  max_per_day INTEGER,
  location_type TEXT NOT NULL DEFAULT 'link',
  location_value TEXT,
  description TEXT,
  questions TEXT NOT NULL DEFAULT '[]',
  is_public INTEGER NOT NULL DEFAULT 1,
  colour TEXT NOT NULL DEFAULT 'sky',
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, slug)
);

CREATE TABLE IF NOT EXISTS availability_schedules (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL DEFAULT 'Working hours',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  is_default INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS availability_rules (
  id TEXT PRIMARY KEY,
  schedule_id TEXT NOT NULL REFERENCES availability_schedules(id),
  weekday INTEGER NOT NULL, -- 0 = Sunday
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_avail_rules ON availability_rules(schedule_id);

CREATE TABLE IF NOT EXISTS availability_overrides (
  id TEXT PRIMARY KEY,
  schedule_id TEXT NOT NULL REFERENCES availability_schedules(id),
  date TEXT NOT NULL, -- yyyy-mm-dd in host timezone
  kind TEXT NOT NULL, -- off | custom
  start_min INTEGER,
  end_min INTEGER
);
CREATE INDEX IF NOT EXISTS idx_avail_overrides ON availability_overrides(schedule_id, date);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  event_type_id TEXT NOT NULL REFERENCES event_types(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  visitor_name TEXT NOT NULL,
  visitor_email TEXT NOT NULL,
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL,
  visitor_tz TEXT NOT NULL DEFAULT 'UTC',
  status TEXT NOT NULL DEFAULT 'confirmed', -- confirmed | cancelled | rescheduled | no_show
  answers TEXT NOT NULL DEFAULT '{}',
  notes TEXT,
  cancel_token_hash TEXT,
  reminders_sent TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id, start_at);
CREATE INDEX IF NOT EXISTS idx_bookings_event ON bookings(event_type_id, start_at);

CREATE TABLE IF NOT EXISTS stats_daily (
  date TEXT NOT NULL,
  domain_id TEXT NOT NULL DEFAULT '',
  mailbox_id TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL DEFAULT '', -- in | out
  provider TEXT NOT NULL DEFAULT '',
  count INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  storage_bytes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, domain_id, mailbox_id, direction, provider)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  meta TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at DESC);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS failed_jobs (
  id TEXT PRIMARY KEY,
  queue TEXT NOT NULL,
  payload TEXT NOT NULL,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

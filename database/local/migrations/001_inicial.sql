-- Banco local do colaborador. Tudo que pertence a alguém leva user_id.

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

-- Preferências deste computador (valor em JSON).
CREATE TABLE preferences (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE accounts (
  user_id           TEXT PRIMARY KEY,
  api_url           TEXT NOT NULL,
  config_json       TEXT,
  cursor            TEXT,
  last_sync_at      TEXT,
  password_verifier TEXT,
  failed_attempts   INTEGER NOT NULL DEFAULT 0,
  locked_until      TEXT
) STRICT;

CREATE TABLE session (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  user_id       TEXT NOT NULL REFERENCES accounts (user_id),
  api_url       TEXT NOT NULL,
  -- Cifrado pelo Windows (safeStorage); NULL quando a cifra não está disponível.
  tokens        BLOB,
  device_status TEXT NOT NULL CHECK (device_status IN ('primary', 'secondary')),
  needs_reauth  INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE time_entries (
  id                 TEXT PRIMARY KEY NOT NULL,
  user_id            TEXT NOT NULL REFERENCES accounts (user_id),
  device_id          TEXT NOT NULL,
  event_type         TEXT NOT NULL CHECK (event_type IN ('clock_in', 'break_start', 'break_end', 'clock_out')),
  work_date          TEXT NOT NULL,
  occurred_at_utc    TEXT NOT NULL,
  local_datetime     TEXT NOT NULL,
  timezone           TEXT NOT NULL,
  utc_offset         INTEGER NOT NULL,
  source             TEXT NOT NULL CHECK (source IN ('manual', 'adjustment')),
  adjusts_entry_id   TEXT,
  clock_suspect      INTEGER NOT NULL CHECK (clock_suspect IN (0, 1)),
  clock_note         TEXT,
  created_at         TEXT NOT NULL,
  -- Únicas colunas que mudam depois da gravação: vêm do servidor.
  recorded_at_server TEXT,
  conflict_reason    TEXT
) STRICT;
CREATE INDEX time_entries_user_day ON time_entries (user_id, work_date);

CREATE TABLE adjustment_requests (
  id                       TEXT PRIMARY KEY NOT NULL,
  user_id                  TEXT NOT NULL REFERENCES accounts (user_id),
  device_id                TEXT NOT NULL,
  kind                     TEXT NOT NULL CHECK (kind IN ('correction', 'inclusion', 'justification')),
  work_date                TEXT NOT NULL,
  time_entry_id            TEXT,
  event_type               TEXT,
  requested_local_datetime TEXT,
  reason                   TEXT NOT NULL,
  status                   TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by              TEXT,
  reviewed_at              TEXT,
  review_note              TEXT,
  created_at               TEXT NOT NULL,
  recorded_at_server       TEXT,
  conflict_reason          TEXT
) STRICT;
CREATE INDEX adjustment_requests_user_day ON adjustment_requests (user_id, work_date);

CREATE TABLE report_signatures (
  id                 TEXT PRIMARY KEY NOT NULL,
  user_id            TEXT NOT NULL REFERENCES accounts (user_id),
  device_id          TEXT NOT NULL,
  reference          TEXT NOT NULL,
  period_start       TEXT NOT NULL,
  period_end         TEXT NOT NULL,
  report_hash        TEXT NOT NULL,
  report_snapshot    TEXT NOT NULL,
  statement          TEXT NOT NULL,
  signed_at_utc      TEXT NOT NULL,
  local_datetime     TEXT NOT NULL,
  timezone           TEXT NOT NULL,
  utc_offset         INTEGER NOT NULL,
  recorded_at_server TEXT,
  conflict_reason    TEXT
) STRICT;
CREATE INDEX report_signatures_user_ref ON report_signatures (user_id, reference);

-- seq dá a ordem de criação mesmo se o relógio do Windows andar para trás.
CREATE TABLE sync_queue (
  seq             INTEGER PRIMARY KEY AUTOINCREMENT,
  id              TEXT NOT NULL UNIQUE,
  user_id         TEXT NOT NULL REFERENCES accounts (user_id),
  kind            TEXT NOT NULL CHECK (kind IN ('time_entry', 'adjustment_request', 'report_signature')),
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'syncing', 'synced', 'retry', 'conflict', 'rejected')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error      TEXT,
  created_at      TEXT NOT NULL
) STRICT;
CREATE INDEX sync_queue_user_status ON sync_queue (user_id, status, seq);

CREATE TABLE notifications_sent (
  user_id TEXT NOT NULL,
  date    TEXT NOT NULL,
  key     TEXT NOT NULL,
  PRIMARY KEY (user_id, date, key)
) STRICT;

-- Imutabilidade. O gatilho de INSERT cobre INSERT OR REPLACE, que apagaria a linha sem disparar o de DELETE.
CREATE TRIGGER time_entries_no_delete BEFORE DELETE ON time_entries
BEGIN SELECT RAISE(ABORT, 'Marcações não podem ser apagadas.'); END;

CREATE TRIGGER time_entries_no_replace BEFORE INSERT ON time_entries
WHEN EXISTS (SELECT 1 FROM time_entries WHERE id = NEW.id)
BEGIN SELECT RAISE(IGNORE); END;

CREATE TRIGGER time_entries_no_update BEFORE UPDATE OF
  id, user_id, device_id, event_type, work_date, occurred_at_utc, local_datetime, timezone, utc_offset,
  source, adjusts_entry_id, clock_suspect, clock_note, created_at ON time_entries
BEGIN SELECT RAISE(ABORT, 'Marcações não podem ser alteradas.'); END;

CREATE TRIGGER report_signatures_no_delete BEFORE DELETE ON report_signatures
BEGIN SELECT RAISE(ABORT, 'Assinaturas não podem ser apagadas.'); END;

CREATE TRIGGER report_signatures_no_replace BEFORE INSERT ON report_signatures
WHEN EXISTS (SELECT 1 FROM report_signatures WHERE id = NEW.id)
BEGIN SELECT RAISE(IGNORE); END;

CREATE TRIGGER report_signatures_no_update BEFORE UPDATE OF
  id, user_id, device_id, reference, period_start, period_end, report_hash, report_snapshot, statement,
  signed_at_utc, local_datetime, timezone, utc_offset ON report_signatures
BEGIN SELECT RAISE(ABORT, 'Assinaturas não podem ser alteradas.'); END;

CREATE TRIGGER adjustment_requests_no_delete BEFORE DELETE ON adjustment_requests
BEGIN SELECT RAISE(ABORT, 'Solicitações não podem ser apagadas.'); END;

CREATE TRIGGER sync_queue_no_delete BEFORE DELETE ON sync_queue WHEN OLD.status <> 'synced'
BEGIN SELECT RAISE(ABORT, 'Há dados não sincronizados neste item.'); END;

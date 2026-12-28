-- Anulação de marcação indevida: um ajuste aprovado com is_void tira a original do cálculo.

ALTER TABLE time_entries ADD COLUMN is_void INTEGER NOT NULL DEFAULT 0 CHECK (is_void IN (0, 1));

DROP TRIGGER time_entries_no_update;
CREATE TRIGGER time_entries_no_update BEFORE UPDATE OF
  id, user_id, device_id, event_type, work_date, occurred_at_utc, local_datetime, timezone, utc_offset,
  source, adjusts_entry_id, is_void, clock_suspect, clock_note, created_at ON time_entries
BEGIN SELECT RAISE(ABORT, 'Marcações não podem ser alteradas.'); END;

-- O CHECK de kind só muda refazendo a tabela.
CREATE TABLE adjustment_requests_new (
  id                       TEXT PRIMARY KEY NOT NULL,
  user_id                  TEXT NOT NULL REFERENCES accounts (user_id),
  device_id                TEXT NOT NULL,
  kind                     TEXT NOT NULL CHECK (kind IN ('correction', 'inclusion', 'removal', 'justification')),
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

INSERT INTO adjustment_requests_new (
  id, user_id, device_id, kind, work_date, time_entry_id, event_type, requested_local_datetime, reason, status,
  reviewed_by, reviewed_at, review_note, created_at, recorded_at_server, conflict_reason)
SELECT
  id, user_id, device_id, kind, work_date, time_entry_id, event_type, requested_local_datetime, reason, status,
  reviewed_by, reviewed_at, review_note, created_at, recorded_at_server, conflict_reason
FROM adjustment_requests;

DROP TABLE adjustment_requests;
ALTER TABLE adjustment_requests_new RENAME TO adjustment_requests;
CREATE INDEX adjustment_requests_user_day ON adjustment_requests (user_id, work_date);
CREATE TRIGGER adjustment_requests_no_delete BEFORE DELETE ON adjustment_requests
BEGIN SELECT RAISE(ABORT, 'Solicitações não podem ser apagadas.'); END;

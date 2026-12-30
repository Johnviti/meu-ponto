-- Decisão de abono das justificativas, recebida do servidor.
ALTER TABLE adjustment_requests ADD COLUMN excused INTEGER CHECK (excused IN (0, 1));

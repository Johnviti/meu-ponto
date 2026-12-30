-- Aprovar uma justificativa passa a dizer se as horas são abonadas ou descontadas. Nulo nas decididas antes.
alter table adjustment_requests add column excused boolean;
alter table adjustment_requests add constraint adjustment_requests_excused_check
  check (excused is null or (kind = 'justification' and status = 'approved'));

-- Abono de horas (partial) e folga paga com o banco (compensation) entram no mesmo calendário.
alter table day_exceptions add column minutes int;
alter table day_exceptions drop constraint day_exceptions_kind_check;
alter table day_exceptions add constraint day_exceptions_kind_check
  check (kind in ('holiday', 'leave', 'day_off', 'partial', 'compensation'));
alter table day_exceptions add constraint day_exceptions_minutes_check
  check ((kind = 'partial') = (minutes is not null) and (minutes is null or minutes between 1 and 1440));
alter table day_exceptions add constraint day_exceptions_partial_user check (kind <> 'partial' or user_id is not null);

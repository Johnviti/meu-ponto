-- Ajuste que anula uma marcação. O trigger de imutabilidade compara a linha inteira, então já cobre a coluna.
alter table time_entries add column is_void boolean not null default false;
alter table time_entries add constraint time_entries_void_is_adjustment
  check (not is_void or (source = 'adjustment' and adjusts_entry_id is not null));

alter table adjustment_requests drop constraint adjustment_requests_kind_check;
alter table adjustment_requests add constraint adjustment_requests_kind_check
  check (kind in ('correction', 'inclusion', 'removal', 'justification'));

-- Primeira chamada feita com o token de acesso emitido junto: prova que a resposta chegou ao cliente.
alter table refresh_tokens add column used_at timestamptz;

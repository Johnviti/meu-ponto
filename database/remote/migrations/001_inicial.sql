-- Uma única sequência para tudo que o cliente baixa: o cursor do pull é só um número.
-- Quem grava nas tabelas com change_seq precisa segurar a trava do usuário (lockUser na API).
create sequence sync_change_seq;

create table company_settings (
  id smallint primary key default 1 check (id = 1),
  name text not null,
  document text not null,
  address text not null,
  closing_day int not null check (closing_day between 0 and 28)
);
insert into company_settings (name, document, address, closing_day) values ('Empresa não configurada', '', '', 15);

create table users (
  id uuid primary key,
  name text not null,
  email text not null unique check (email = lower(email)),
  registration text not null,
  job_title text not null,
  department text not null,
  admission_date date not null,
  tracking_start_date date not null,
  opening_bank_minutes int not null default 0,
  password_hash text not null,
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now()
);

-- Chave composta: o id identifica a instalação, e dois colaboradores podem usar o mesmo computador.
create table devices (
  user_id uuid not null references users (id),
  id uuid not null,
  name text not null,
  platform text not null,
  app_version text not null,
  status text not null check (status in ('primary', 'secondary', 'blocked')),
  created_at timestamptz not null default now(),
  last_login_at timestamptz,
  last_sync_at timestamptz,
  primary key (user_id, id)
);
create unique index devices_one_primary on devices (user_id) where status = 'primary';

create table refresh_tokens (
  id uuid primary key,
  family_id uuid not null,
  parent_id uuid references refresh_tokens (id) on delete set null,
  user_id uuid not null,
  device_id uuid not null,
  token_hash text not null unique,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  rotated_at timestamptz,
  revoked_at timestamptz,
  foreign key (user_id, device_id) references devices (user_id, id)
);
create index refresh_tokens_family on refresh_tokens (family_id);
create index refresh_tokens_parent on refresh_tokens (parent_id);
create index refresh_tokens_device on refresh_tokens (user_id, device_id);

create table work_schedules (
  id uuid primary key,
  user_id uuid not null references users (id),
  code text not null,
  work_days int[] not null,
  expected_start text not null,
  expected_break_start text not null,
  expected_break_end text not null,
  expected_end text not null,
  timezone text not null,
  version int not null,
  effective_from date not null,
  tolerance_per_punch_minutes int not null check (tolerance_per_punch_minutes >= 0),
  tolerance_daily_minutes int not null check (tolerance_daily_minutes >= 0),
  created_at timestamptz not null default now(),
  unique (user_id, version)
);

-- user_id nulo vale para todos.
create table day_exceptions (
  id uuid primary key,
  user_id uuid references users (id),
  date date not null,
  kind text not null check (kind in ('holiday', 'leave', 'day_off')),
  label text not null
);
create unique index day_exceptions_all on day_exceptions (date) where user_id is null;
create unique index day_exceptions_user on day_exceptions (user_id, date) where user_id is not null;

create table time_entries (
  id uuid primary key,
  user_id uuid not null references users (id),
  device_id uuid not null,
  event_type text not null check (event_type in ('clock_in', 'break_start', 'break_end', 'clock_out')),
  work_date date not null,
  occurred_at timestamptz not null,
  -- Horário de parede como o colaborador viu; texto para nenhum driver converter fuso.
  local_datetime text not null,
  timezone text not null,
  utc_offset int not null,
  source text not null check (source in ('manual', 'adjustment')),
  adjusts_entry_id uuid references time_entries (id),
  clock_suspect boolean not null,
  clock_note text,
  created_at timestamptz not null,
  recorded_at_server timestamptz not null default now(),
  conflict_reason text,
  change_seq bigint not null default nextval('sync_change_seq'),
  foreign key (user_id, device_id) references devices (user_id, id)
);
create index time_entries_day on time_entries (user_id, work_date);
create unique index time_entries_sync on time_entries (user_id, change_seq);

create table adjustment_requests (
  id uuid primary key,
  user_id uuid not null references users (id),
  device_id uuid not null,
  kind text not null check (kind in ('correction', 'inclusion', 'justification')),
  work_date date not null,
  time_entry_id uuid references time_entries (id),
  event_type text check (event_type in ('clock_in', 'break_start', 'break_end', 'clock_out')),
  requested_local_datetime text,
  reason text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by text,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null,
  recorded_at_server timestamptz not null default now(),
  conflict_reason text,
  change_seq bigint not null default nextval('sync_change_seq'),
  foreign key (user_id, device_id) references devices (user_id, id)
);
create unique index adjustment_requests_sync on adjustment_requests (user_id, change_seq);

create table report_signatures (
  id uuid primary key,
  user_id uuid not null references users (id),
  device_id uuid not null,
  reference text not null,
  period_start date not null,
  period_end date not null,
  report_hash text not null,
  report_snapshot text not null,
  statement text not null,
  signed_at timestamptz not null,
  local_datetime text not null,
  timezone text not null,
  utc_offset int not null,
  recorded_at_server timestamptz not null default now(),
  conflict_reason text,
  change_seq bigint not null default nextval('sync_change_seq'),
  foreign key (user_id, device_id) references devices (user_id, id)
);
create index report_signatures_reference on report_signatures (reference, user_id);
create unique index report_signatures_sync on report_signatures (user_id, change_seq);

create table audit_logs (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor text not null,
  action text not null,
  user_id uuid,
  device_id uuid,
  entity_id uuid,
  detail jsonb
);
create index audit_logs_user on audit_logs (user_id, at);

-- Registro de ponto, assinatura e auditoria não mudam nem somem, nem por engano de código.
create function forbid_change() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and tg_level = 'ROW' then
    if to_jsonb(new) - 'conflict_reason' - 'change_seq' = to_jsonb(old) - 'conflict_reason' - 'change_seq' then
      return new;
    end if;
  end if;
  raise exception '% é imutável: % não é permitido', tg_table_name, tg_op using errcode = 'restrict_violation';
end $$;

create trigger time_entries_immutable before update or delete on time_entries
  for each row execute function forbid_change();
create trigger time_entries_no_truncate before truncate on time_entries
  for each statement execute function forbid_change();
create trigger report_signatures_immutable before update or delete on report_signatures
  for each row execute function forbid_change();
create trigger report_signatures_no_truncate before truncate on report_signatures
  for each statement execute function forbid_change();
create trigger audit_logs_immutable before update or delete on audit_logs
  for each row execute function forbid_change();
create trigger audit_logs_no_truncate before truncate on audit_logs
  for each statement execute function forbid_change();

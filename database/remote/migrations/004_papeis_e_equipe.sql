-- Todo usuário é colaborador; gestor e RH são papéis a mais, e a mesma pessoa pode ter os dois.
create table user_roles (
  user_id uuid not null references users (id),
  role text not null check (role in ('manager', 'hr')),
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

-- A equipe do gestor é quem aponta para ele. Ninguém é gestor de si mesmo: não decidiria os próprios pedidos.
alter table users add column manager_id uuid references users (id);
alter table users add constraint users_not_own_manager check (manager_id <> id);
create index users_manager on users (manager_id) where manager_id is not null;

-- Quem fez, quando foi pelo aplicativo. O nome em actor pode mudar ou se repetir.
alter table audit_logs add column actor_id uuid references users (id);

create index adjustment_requests_pending on adjustment_requests (user_id) where status = 'pending';

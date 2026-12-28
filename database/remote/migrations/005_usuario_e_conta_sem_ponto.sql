-- A entrada é por nome de usuário (nome.sobrenome), não por e-mail.
alter table users rename column email to username;
update users set username = split_part(username, '@', 1);
alter table users add constraint users_username_format
  check (username ~ '^[a-z0-9][a-z0-9._-]{0,58}[a-z0-9]$');

-- A senha inicial só serve para criar a definitiva, no primeiro acesso.
alter table users add column must_change_password boolean not null default false;

-- Quem só gerencia (gestor ou RH sem controle de jornada) usa o aplicativo sem bater ponto.
alter table users add column tracks_time boolean not null default true;

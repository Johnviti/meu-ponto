-- entries:suspicious e report:status buscam os avisos de cada marcação.
create index audit_logs_entity on audit_logs (entity_id) where entity_id is not null;

import { useState } from 'react';
import type { Role, Staff } from '@meuponto/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, Select } from '@/components/ui/field';
import { Empty, LoadError, Loading } from '@/components/ui/states';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { cn } from '@/lib/cn';
import { firstAndLast, plural } from '@/lib/format';
import { ROLE_LABELS } from '@/lib/labels';
import { matches, PersonCell, SearchBox, thClass, theadClass } from './parts';

type Member = Staff['people'][number];
const load = () => window.meuPonto.management.staff();

export function StaffPage() {
  const { data, error, reload } = useQuery(load);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Member>();
  const people = data?.people ?? [];
  const visible = people.filter((p) => matches(p, search));
  const orphans = people.filter(
    (p) => p.tracksTime && p.status === 'active' && !p.managerId && !p.self,
  ).length;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SearchBox value={search} onChange={setSearch} />
        {orphans > 0 && (
          <p className="text-[13px] text-muted">
            {plural(orphans, 'pessoa sem gestor: só', 'pessoas sem gestor: só')} o RH decide os
            pedidos.
          </p>
        )}
      </div>
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {!data && !error && <Loading />}
      {data && (
        <Card data-tour="staff" className="overflow-x-auto p-3">
          {visible.length === 0 ? (
            <Empty title="Ninguém encontrado">Mude a busca.</Empty>
          ) : (
            <table className="w-full min-w-[760px] table-fixed text-left text-[13px]">
              <thead className={theadClass}>
                <tr>
                  <th className={cn(thClass, 'w-[33%] rounded-l-control pl-4')}>Pessoa</th>
                  <th className={cn(thClass, 'w-[24%]')}>Papéis</th>
                  <th className={thClass}>Gestor</th>
                  <th className={cn(thClass, 'w-[13%]')}>Jornada</th>
                  <th className={cn(thClass, 'w-[100px] rounded-r-control')}>
                    <span className="sr-only">Editar</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {visible.map((person) => (
                  <Row
                    key={person.id}
                    person={person}
                    manager={people.find((p) => p.id === person.managerId)}
                    onEdit={() => setEditing(person)}
                  />
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}
      {editing && (
        <AccessDialog
          key={editing.id}
          person={editing}
          people={people}
          onClose={() => setEditing(undefined)}
          onDone={() => {
            setEditing(undefined);
            void reload();
          }}
        />
      )}
    </>
  );
}

function Row(props: { person: Member; manager: Member | undefined; onEdit: () => void }) {
  const { person, manager, onEdit } = props;
  return (
    <tr className={cn('hover:bg-lilac-soft', person.status === 'inactive' && 'text-muted')}>
      <td className="py-3 pr-3 pl-4">
        <PersonCell person={person} self={person.self} />
      </td>
      <td className="py-3 pr-3">
        <span className="flex flex-wrap gap-1.5">
          <Badge tone="neutral">{person.tracksTime ? 'Colaborador' : 'Não bate ponto'}</Badge>
          {person.roles.map((role) => (
            <Badge key={role} tone={role === 'hr' ? 'success' : 'primary'}>
              {ROLE_LABELS[role]}
            </Badge>
          ))}
          {person.status === 'inactive' && <Badge tone="danger">Inativo</Badge>}
        </span>
      </td>
      <td className="truncate py-3 pr-3">
        {manager ? (
          firstAndLast(manager.name)
        ) : (
          <span className="text-muted">{person.tracksTime ? 'Sem gestor' : '-'}</span>
        )}
      </td>
      <td className="tabular py-3 pr-3">
        {!person.tracksTime
          ? '-'
          : (person.schedule?.replace('-', ' às ') ?? (
              <span className="text-danger-ink">Não definida</span>
            ))}
      </td>
      <td className="py-3 pr-3 text-right">
        {person.self ? (
          <span
            className="text-xs text-muted"
            title="Outra pessoa do RH precisa mudar o seu acesso"
          >
            Só leitura
          </span>
        ) : (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Editar acesso de ${person.name}`}
            onClick={onEdit}
          >
            Editar
          </Button>
        )}
      </td>
    </tr>
  );
}

function AccessDialog(props: {
  person: Member;
  people: Member[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { person, people, onClose, onDone } = props;
  const { busy, error, run } = useAction();
  const toast = useToast();
  const [roles, setRoles] = useState(person.roles);
  const [managerId, setManagerId] = useState(person.managerId ?? '');
  const team = people.filter((p) => p.managerId === person.id && p.status === 'active').length;
  const managers = people.filter(
    (p) =>
      p.id === person.managerId ||
      (p.id !== person.id && p.status === 'active' && p.roles.includes('manager')),
  );
  const toggle = (role: Role) => (on: boolean) =>
    setRoles((current) => (on ? [...current, role] : current.filter((r) => r !== role)));

  const save = async () => {
    const result = await run(() =>
      window.meuPonto.management.setAccess({
        userId: person.id,
        access: { roles, managerId: managerId || null },
      }),
    );
    if (!result.ok) return;
    toast.success(`Acesso de ${firstAndLast(person.name)} atualizado.`);
    onDone();
  };

  return (
    <ConfirmDialog
      title={`Acesso de ${firstAndLast(person.name)}`}
      confirmLabel="Salvar"
      busy={busy}
      error={error}
      onConfirm={() => void save()}
      onClose={onClose}
    >
      <div className="divide-y divide-line">
        <Switch
          label="Gestor"
          hint={
            team > 0
              ? `${plural(team, 'pessoa responde', 'pessoas respondem')} a ${firstAndLast(person.name)}.`
              : 'Vê a própria equipe e decide os pedidos dela.'
          }
          checked={roles.includes('manager')}
          disabled={busy}
          onChange={toggle('manager')}
        />
        <Switch
          label="RH"
          hint="Vê todos os colaboradores, anula marcações e define acessos."
          checked={roles.includes('hr')}
          disabled={busy}
          onChange={toggle('hr')}
        />
      </div>
      {person.tracksTime && (
        <Field label="Responde a" hint="Quem decide os pedidos desta pessoa, além do RH.">
          {(field) => (
            <Select
              {...field}
              value={managerId}
              disabled={busy}
              onChange={(event) => setManagerId(event.target.value)}
            >
              <option value="">Sem gestor</option>
              {managers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      <p className="text-xs text-muted">
        {person.tracksTime
          ? 'Com qualquer papel, a pessoa continua marcando o próprio ponto.'
          : 'Esta conta só gerencia: não bate ponto nem assina cartão.'}{' '}
        A mudança aparece no aplicativo da pessoa na próxima sincronização.
      </p>
    </ConfirmDialog>
  );
}

import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { UserPlus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Empty, LoadError, Loading } from '@/components/ui/states';
import { useQuery } from '@/hooks/use-query';
import { useSetup } from '@/hooks/use-setup';
import { cn } from '@/lib/cn';
import { firstAndLast, plural } from '@/lib/format';
import { ROLE_LABELS } from '@/lib/labels';
import { matches, PersonCell, SearchBox, thClass, theadClass } from './parts';
import { ResetPasswordDialog, StatusDialog } from './people/account-dialogs';
import { EditPersonDialog } from './people/edit-person-dialog';
import { canEdit, missingOf, type Member } from './people/form';
import { InitialPasswordDialog, type Issued } from './people/initial-password';
import { NewPersonDialog } from './people/new-person-dialog';

const load = () => window.meuPonto.management.staff();

type Open =
  | { kind: 'new' }
  | { kind: 'edit' | 'password' | 'status'; id: string }
  | { kind: 'issued'; issued: Issued };

export function StaffPage() {
  const { data, error, reload } = useQuery(load);
  const setup = useSetup();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<Open | null>(null);
  /** O guia do primeiro acesso acompanha o que é cadastrado aqui. */
  const refresh = async () => {
    if (setup.incomplete) void setup.reload();
    await reload();
  };
  const people = data?.people ?? [];
  const visible = people.filter((p) => matches(p, search));
  const orphans = people.filter(
    (p) => p.tracksTime && p.status === 'active' && !p.managerId && !p.self,
  ).length;

  // O guia do primeiro acesso chega com ?novo=1 (cadastrar) ou ?eu=1 (o próprio cadastro).
  const self = people.find((p) => p.self && canEdit(p));
  const asked: Open | null = !data
    ? null
    : params.has('novo')
      ? { kind: 'new' }
      : params.has('eu') && self
        ? { kind: 'edit', id: self.id }
        : null;
  const open = chosen ?? asked;
  const show = (next: Open | null) => {
    setChosen(next);
    if (params.has('novo') || params.has('eu')) setParams({}, { replace: true });
  };
  const close = () => show(null);
  const person = open && 'id' in open ? people.find((p) => p.id === open.id) : undefined;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SearchBox value={search} onChange={setSearch} />
        <div className="flex flex-wrap items-center gap-4">
          {orphans > 0 && (
            <p className="text-[13px] text-muted">
              {plural(orphans, 'pessoa sem gestor: só', 'pessoas sem gestor: só')} o RH decide os
              pedidos.
            </p>
          )}
          {data && (
            <Button data-tour="staff-new" onClick={() => show({ kind: 'new' })}>
              <UserPlus className="size-4" aria-hidden /> Cadastrar pessoa
            </Button>
          )}
        </div>
      </div>
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {!data && !error && <Loading />}
      {data && (
        <Card data-tour="staff" className="overflow-x-auto p-3">
          {visible.length === 0 ? (
            <Empty title="Ninguém encontrado">Mude a busca ou cadastre a pessoa.</Empty>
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
                {visible.map((item) => (
                  <Row
                    key={item.id}
                    person={item}
                    manager={people.find((p) => p.id === item.managerId)}
                    onEdit={() => show({ kind: 'edit', id: item.id })}
                  />
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}
      {open?.kind === 'new' && (
        <NewPersonDialog
          people={people}
          onClose={close}
          onCreated={(issued) => {
            show({ kind: 'issued', issued });
            void refresh();
          }}
        />
      )}
      {open?.kind === 'issued' && <InitialPasswordDialog issued={open.issued} onClose={close} />}
      {person && open?.kind === 'edit' && (
        <EditPersonDialog
          key={person.id}
          person={person}
          people={people}
          onChanged={refresh}
          onAccount={(kind) => show({ kind, id: person.id })}
          onClose={close}
        />
      )}
      {person && open?.kind === 'password' && (
        <ResetPasswordDialog
          person={person}
          onIssued={(issued) => show({ kind: 'issued', issued })}
          onClose={close}
        />
      )}
      {person && open?.kind === 'status' && (
        <StatusDialog
          person={person}
          people={people}
          onClose={close}
          onDone={() => {
            close();
            void refresh();
          }}
        />
      )}
    </>
  );
}

function Row(props: { person: Member; manager: Member | undefined; onEdit: () => void }) {
  const { person, manager, onEdit } = props;
  const missing = missingOf(person);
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
          {person.status === 'inactive' ? (
            <Badge tone="danger">Inativo</Badge>
          ) : (
            missing.length > 0 && <Badge tone="warning">Falta {missing.join(' e ')}</Badge>
          )}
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
        {!person.tracksTime ? (
          '-'
        ) : person.schedule ? (
          `${person.schedule.expectedStart} às ${person.schedule.expectedEnd}`
        ) : (
          <span className="text-danger-ink">Não definida</span>
        )}
      </td>
      <td className="py-3 pr-3 text-right">
        {canEdit(person) ? (
          <Button variant="outline" size="sm" aria-label={`Editar ${person.name}`} onClick={onEdit}>
            Editar
          </Button>
        ) : (
          <span className="text-xs text-muted" title="Outra pessoa do RH cuida do seu cadastro">
            Só leitura
          </span>
        )}
      </td>
    </tr>
  );
}

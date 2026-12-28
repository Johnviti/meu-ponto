import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { KeyRound, UserCheck, UserX } from 'lucide-react';
import { profileInputSchema, scheduleInputSchema, toLocal } from '@meuponto/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useTimezone } from '@/hooks/use-dashboard';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/dates';
import { firstAndLast, plural } from '@/lib/format';
import { AccessFields, DateInput, ProfileFields, ScheduleFields, TrackingField } from './fields';
import {
  errorsOf,
  focusFirstError,
  profileDraftOf,
  profileOf,
  STANDARD_SCHEDULE,
  startErrors,
  toIsoDate,
  type AccessDraft,
  type Errors,
  type Member,
} from './form';

type Tab = 'profile' | 'schedule' | 'access';
const TAB_LABELS: Record<Tab, string> = {
  profile: 'Dados',
  schedule: 'Jornada',
  access: 'Acesso',
};

type Action = ReturnType<typeof useAction>;
interface PanelProps {
  person: Member;
  action: Action;
  onSaved: () => Promise<void>;
}

export function EditPersonDialog(props: {
  person: Member;
  people: Member[];
  /** Termina quando a lista já está atualizada. */
  onChanged: () => Promise<void>;
  onAccount: (change: 'password' | 'status') => void;
  onClose: () => void;
}) {
  const { person, people, onChanged, onAccount, onClose } = props;
  const action = useAction();
  const toast = useToast();
  const id = useId();
  const tabs: Tab[] = [
    'profile',
    ...(person.tracksTime ? (['schedule'] as const) : []),
    // Ninguém muda o próprio acesso, nem gera senha para si.
    ...(person.self ? [] : (['access'] as const)),
  ];
  const [tab, setTab] = useState<Tab>('profile');

  /** Quem está completando o cadastro segue para o que falta; nos outros casos, terminou. */
  const saved = (from: Tab) => async () => {
    toast.success(`Cadastro de ${firstAndLast(person.name)} atualizado.`);
    // A Jornada parte da data de início que acabou de ser salva em Dados.
    await onChanged();
    if (from === 'profile' && person.tracksTime && !person.schedule) setTab('schedule');
    else if (from === 'schedule' && !person.registration) setTab('profile');
    else onClose();
  };
  const common = { person, action };

  return (
    <Dialog title={person.name} wide busy={action.busy} onClose={onClose}>
      <div role="tablist" aria-label="Cadastro" className="mb-5 flex gap-1 border-b border-line">
        {tabs.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`${id}-${key}`}
            aria-selected={tab === key}
            aria-controls={`${id}-panel`}
            disabled={action.busy}
            onClick={() => {
              action.clearError();
              setTab(key);
            }}
            className={cn(
              '-mb-px border-b-2 px-4 py-2 text-sm font-semibold transition-colors',
              tab === key
                ? 'border-navy text-navy'
                : 'border-transparent text-muted hover:text-navy',
            )}
          >
            {TAB_LABELS[key]}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
        {tab === 'profile' && <ProfilePanel {...common} onSaved={saved('profile')} />}
        {tab === 'schedule' && <SchedulePanel {...common} onSaved={saved('schedule')} />}
        {tab === 'access' && (
          <AccessPanel
            {...common}
            people={people}
            onSaved={saved('access')}
            onAccount={onAccount}
          />
        )}
      </div>
    </Dialog>
  );
}

function PanelForm(props: { action: Action; onSubmit: () => void; children: ReactNode }) {
  const { action, onSubmit, children } = props;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit();
    focusFirstError(event.currentTarget);
  };
  return (
    <form noValidate onSubmit={submit} className="space-y-4 pb-3">
      {children}
      {action.error && (
        <Alert tone="danger" live>
          {action.error.message}
        </Alert>
      )}
      <div className="flex justify-end">
        <Button type="submit" loading={action.busy}>
          Salvar
        </Button>
      </div>
    </form>
  );
}

function ProfilePanel({ person, action, onSaved }: PanelProps) {
  const { busy, run } = action;
  const [draft, setDraft] = useState(() => profileDraftOf(person));
  const [errors, setErrors] = useState<Errors>({});
  const submit = async () => {
    const data = profileOf(draft, person.tracksTime);
    // Sem ponto o início não aparece, e o que já foi contado não muda.
    if (!person.tracksTime || person.hasRecords) data.trackingStartDate = person.trackingStartDate;
    const parsed = profileInputSchema.safeParse(data);
    const found = {
      ...(person.tracksTime && !person.hasRecords && startErrors(data)),
      ...(parsed.success ? {} : errorsOf(parsed.error)),
    };
    setErrors(found);
    if (!parsed.success || Object.keys(found).length > 0) return;
    const result = await run(() =>
      window.meuPonto.management.updatePerson({ userId: person.id, profile: parsed.data }),
    );
    if (result.ok) await onSaved();
  };
  return (
    <PanelForm action={action} onSubmit={() => void submit()}>
      {person.signedCards > 0 && (
        <Alert tone="warning">
          Estes dados fazem parte do cartão assinado. Mudar pede nova assinatura de{' '}
          {plural(person.signedCards, 'cartão', 'cartões')}.
        </Alert>
      )}
      <div className="grid gap-x-4 gap-y-3 min-[620px]:grid-cols-2">
        <Field label="Nome completo" error={errors.name ?? null}>
          {(field) => (
            <Input
              {...field}
              autoComplete="off"
              value={draft.name}
              disabled={busy}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          )}
        </Field>
        <Field label="Usuário" hint="Não muda.">
          {(field) => <Input {...field} value={person.username} disabled />}
        </Field>
      </div>
      <ProfileFields
        draft={draft}
        errors={errors}
        disabled={busy}
        onChange={(change) => setDraft({ ...draft, ...change })}
      />
      {person.tracksTime && (
        <TrackingField
          value={draft.tracking}
          error={errors.trackingStartDate}
          disabled={busy}
          fixed={person.hasRecords}
          onChange={(tracking) => setDraft({ ...draft, tracking })}
        />
      )}
    </PanelForm>
  );
}

function SchedulePanel({ person, action, onSaved }: PanelProps) {
  const { busy, run } = action;
  const today = toLocal(new Date(), useTimezone()).localDatetime.slice(0, 10);
  const [draft, setDraft] = useState(() => person.schedule ?? STANDARD_SCHEDULE);
  const [from, setFrom] = useState(() =>
    formatDate(person.hasRecords ? today : person.trackingStartDate),
  );
  const [errors, setErrors] = useState<Errors>({});
  const effectiveFrom = toIsoDate(from);
  const submit = async () => {
    const parsed = scheduleInputSchema.safeParse({ ...draft, effectiveFrom });
    setErrors(parsed.success ? {} : errorsOf(parsed.error));
    if (!parsed.success) return;
    const result = await run(() =>
      window.meuPonto.management.setSchedule({ userId: person.id, schedule: parsed.data }),
    );
    if (result.ok) await onSaved();
  };
  return (
    <PanelForm action={action} onSubmit={() => void submit()}>
      {person.schedule && (
        <p className="text-[13px] text-muted">
          A jornada atual vale desde {formatDate(person.schedule.effectiveFrom)}. A nova entra na
          data que você escolher, e os dias anteriores continuam com a antiga.
        </p>
      )}
      <ScheduleFields
        draft={draft}
        errors={errors}
        disabled={busy}
        onChange={(change) => setDraft({ ...draft, ...change })}
      />
      <Field label="Vale a partir de" error={errors.effectiveFrom ?? null} className="max-w-72">
        {(field) => <DateInput {...field} value={from} disabled={busy} onChange={setFrom} />}
      </Field>
      {person.hasRecords && effectiveFrom !== '' && effectiveFrom < today && (
        <Alert tone="warning">
          A data já passou: os dias desde então serão recalculados, e cartões assinados que mudarem
          pedirão nova assinatura.
        </Alert>
      )}
    </PanelForm>
  );
}

function AccessPanel(
  props: PanelProps & {
    people: Member[];
    onAccount: (change: 'password' | 'status') => void;
  },
) {
  const { person, people, action, onSaved, onAccount } = props;
  const { busy, run } = action;
  const [draft, setDraft] = useState<AccessDraft>({
    roles: person.roles,
    managerId: person.managerId ?? '',
  });
  const active = person.status === 'active';
  const submit = async () => {
    const result = await run(() =>
      window.meuPonto.management.setAccess({
        userId: person.id,
        access: { roles: draft.roles, managerId: draft.managerId || null },
      }),
    );
    if (result.ok) await onSaved();
  };
  return (
    <>
      <PanelForm action={action} onSubmit={() => void submit()}>
        <AccessFields
          draft={draft}
          disabled={busy}
          people={people}
          person={person}
          tracksTime={person.tracksTime}
          onChange={(change) => setDraft({ ...draft, ...change })}
        />
        <p className="text-xs text-muted">
          {person.tracksTime
            ? 'Com qualquer papel, a pessoa continua marcando o próprio ponto.'
            : 'Esta conta só gerencia: não bate ponto nem assina cartão.'}{' '}
          A mudança aparece no aplicativo da pessoa na próxima sincronização.
        </p>
      </PanelForm>
      <div className="mt-2 mb-3 flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <Button
          variant="outline"
          disabled={busy || !active}
          title={active ? undefined : 'Reative a conta antes'}
          onClick={() => onAccount('password')}
        >
          <KeyRound className="size-4" aria-hidden /> Gerar nova senha
        </Button>
        <Button
          variant={active ? 'dangerOutline' : 'success'}
          disabled={busy}
          onClick={() => onAccount('status')}
        >
          {active ? (
            <UserX className="size-4" aria-hidden />
          ) : (
            <UserCheck className="size-4" aria-hidden />
          )}
          {active ? 'Desativar conta' : 'Reativar conta'}
        </Button>
      </div>
    </>
  );
}

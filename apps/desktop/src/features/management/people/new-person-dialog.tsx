import { useState, type FormEvent, type ReactNode } from 'react';
import { newPersonSchema, toLocal } from '@meuponto/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { SlowHint } from '@/components/ui/slow-hint';
import { Switch } from '@/components/ui/switch';
import { useAction } from '@/hooks/use-action';
import { useTimezone } from '@/hooks/use-dashboard';
import { formatDate } from '@/lib/dates';
import { AccessFields, ProfileFields, ScheduleFields, TrackingField } from './fields';
import {
  errorsOf,
  focusFirstError,
  profileOf,
  STANDARD_SCHEDULE,
  startErrors,
  suggestUsername,
  toIsoDate,
  type AccessDraft,
  type Errors,
  type Member,
  type ProfileDraft,
} from './form';
import type { Issued } from './initial-password';

export function NewPersonDialog(props: {
  people: Member[];
  onClose: () => void;
  onCreated: (issued: Issued) => void;
}) {
  const { people, onClose, onCreated } = props;
  const { busy, error, run } = useAction();
  const timezone = useTimezone();
  const [profile, setProfile] = useState<ProfileDraft>(() => ({
    name: '',
    registration: '',
    jobTitle: '',
    department: '',
    admission: '',
    tracking: formatDate(toLocal(new Date(), timezone).localDatetime),
  }));
  /** null: ainda acompanha o nome. */
  const [typed, setTyped] = useState<string | null>(null);
  const username = typed ?? suggestUsername(profile.name);
  const [tracksTime, setTracksTime] = useState(true);
  const [schedule, setSchedule] = useState(STANDARD_SCHEDULE);
  const [access, setAccess] = useState<AccessDraft>({ roles: [], managerId: '' });
  const [errors, setErrors] = useState<Errors>({});

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = profileOf(profile, tracksTime);
    const parsed = newPersonSchema.safeParse({
      ...data,
      username,
      tracksTime,
      roles: access.roles,
      managerId: (tracksTime && access.managerId) || null,
      schedule: tracksTime ? { ...schedule, effectiveFrom: toIsoDate(profile.tracking) } : null,
    });
    const found = {
      ...startErrors(data),
      ...(parsed.success ? {} : errorsOf(parsed.error)),
    };
    setErrors(found);
    if (!parsed.success || Object.keys(found).length > 0) {
      focusFirstError(form);
      return;
    }
    const result = await run(() => window.meuPonto.management.createPerson(parsed.data));
    if (result.ok) onCreated({ ...result.data, name: parsed.data.name });
  };

  return (
    <Dialog
      title="Cadastrar pessoa"
      wide
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button type="submit" form="new-person" loading={busy}>
            Cadastrar
          </Button>
        </>
      }
    >
      <form
        id="new-person"
        noValidate
        onSubmit={(event) => void submit(event)}
        className="space-y-6"
      >
        <Section title="Dados">
          <div className="grid gap-x-4 gap-y-3 min-[620px]:grid-cols-2">
            <Field label="Nome completo" error={errors.name ?? null}>
              {(field) => (
                <Input
                  {...field}
                  autoFocus
                  autoComplete="off"
                  value={profile.name}
                  disabled={busy}
                  onChange={(event) => setProfile({ ...profile, name: event.target.value })}
                />
              )}
            </Field>
            <Field
              label="Usuário"
              hint="É com ele que a pessoa entra. Não muda depois."
              error={errors.username ?? null}
            >
              {(field) => (
                <Input
                  {...field}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="nome.sobrenome"
                  value={username}
                  disabled={busy}
                  onChange={(event) => setTyped(event.target.value.toLowerCase())}
                />
              )}
            </Field>
          </div>
          <ProfileFields
            draft={profile}
            errors={errors}
            disabled={busy}
            onChange={(change) => setProfile({ ...profile, ...change })}
          />
        </Section>
        <Section title="Ponto">
          <Switch
            label="Bate ponto"
            hint={
              tracksTime
                ? 'Marca a jornada e assina o cartão todo mês.'
                : 'Só gerencia: não marca, não assina e não aparece nos cartões.'
            }
            checked={tracksTime}
            disabled={busy}
            onChange={setTracksTime}
          />
          {tracksTime && (
            <>
              <ScheduleFields
                draft={schedule}
                errors={errors}
                disabled={busy}
                onChange={(change) => setSchedule({ ...schedule, ...change })}
              />
              <TrackingField
                value={profile.tracking}
                error={errors.trackingStartDate}
                disabled={busy}
                onChange={(tracking) => setProfile({ ...profile, tracking })}
              />
            </>
          )}
        </Section>
        <Section title="Acesso">
          <AccessFields
            draft={access}
            disabled={busy}
            people={people}
            person={null}
            tracksTime={tracksTime}
            onChange={(change) => setAccess({ ...access, ...change })}
          />
          {!tracksTime && access.roles.length === 0 && (
            <Alert tone="warning">
              Sem papel e sem ponto, esta pessoa só verá as Preferências do aplicativo.
            </Alert>
          )}
        </Section>
        {error && (
          <Alert tone="danger" live>
            {error.message}
          </Alert>
        )}
        {busy && <SlowHint />}
      </form>
    </Dialog>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="border-b border-line pb-2 text-xs font-semibold text-lilac-ink">{title}</h3>
      {children}
    </section>
  );
}

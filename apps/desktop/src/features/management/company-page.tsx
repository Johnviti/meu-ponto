import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  formatCnpj,
  isCnpj,
  periodForDate,
  toLocal,
  type CompanyDetails,
  type CompanyInput,
} from '@meuponto/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, Input, Select } from '@/components/ui/field';
import { LoadError, Loading } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useTimezone } from '@/hooks/use-dashboard';
import { useQuery } from '@/hooks/use-query';
import { useSetup } from '@/hooks/use-setup';
import { formatPeriod } from '@/lib/dates';
import { plural } from '@/lib/format';

const load = () => window.meuPonto.management.getCompany();
const CLOSING_DAYS = [...Array.from({ length: 28 }, (_, i) => i + 1), 0];

export function CompanyPage() {
  const { data, error, reload } = useQuery(load);
  return (
    <>
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {!data && !error && <Loading />}
      {data && <CompanyForm details={data} onSaved={reload} />}
    </>
  );
}

type Problems = Partial<Record<keyof CompanyInput, string>>;

const check = ({ name, document, address }: CompanyInput): Problems => ({
  ...(name.trim().length < 2 && { name: 'Informe o nome da empresa.' }),
  ...(!isCnpj(document) && { document: 'Este CNPJ não confere. Veja se falta algum número.' }),
  ...(address.trim().length < 5 && { address: 'Informe o endereço.' }),
});

/** Antes do primeiro cadastro o servidor manda dados provisórios, que não servem de começo. */
const initial = ({ company, configured }: CompanyDetails): CompanyInput =>
  configured
    ? { ...company, document: formatCnpj(company.document) }
    : { name: '', document: '', address: '', closingDay: company.closingDay };

function CompanyForm(props: { details: CompanyDetails; onSaved: () => Promise<void> }) {
  const { details, onSaved } = props;
  const { signedCards, configured } = details;
  const saved = initial(details);
  const [form, setForm] = useState(saved);
  const [problems, setProblems] = useState<Problems>({});
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run, clearError } = useAction();
  const setup = useSetup();
  const navigate = useNavigate();
  const toast = useToast();
  const today = toLocal(new Date(), useTimezone()).localDatetime.slice(0, 10);

  const set = <K extends keyof CompanyInput>(key: K, value: CompanyInput[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setProblems((current) => ({ ...current, [key]: undefined }));
  };
  const changed = (...keys: (keyof CompanyInput)[]) =>
    keys.some((key) => String(form[key]).trim() !== String(saved[key]));

  const save = async () => {
    const result = await run(() => window.meuPonto.management.saveCompany(form));
    if (!result.ok) return;
    setConfirming(false);
    toast.success('Dados da empresa salvos.');
    if (setup.incomplete) {
      await setup.reload();
      return navigate('/rh');
    }
    await onSaved();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = check(form);
    setProblems(found);
    if (Object.keys(found).length) return;
    // O endereço não faz parte do que foi assinado.
    if (signedCards > 0 && changed('name', 'document', 'closingDay')) {
      clearError();
      return setConfirming(true);
    }
    void save();
  };

  return (
    <Card data-tour="company" className="max-w-3xl">
      <CardTitle>Dados da empresa</CardTitle>
      <p className="-mt-3 mb-5 text-[13px] text-muted">
        Aparecem no alto de todos os cartões de ponto.
      </p>
      <form noValidate onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 min-[1100px]:grid-cols-[3fr_2fr]">
          <Field label="Nome da empresa" error={problems.name}>
            {(field) => (
              <Input
                {...field}
                maxLength={200}
                autoComplete="organization"
                value={form.name}
                onChange={(event) => set('name', event.target.value)}
              />
            )}
          </Field>
          <Field label="CNPJ" error={problems.document}>
            {(field) => (
              <Input
                {...field}
                className="tabular"
                placeholder="00.000.000/0000-00"
                autoComplete="off"
                spellCheck={false}
                value={form.document}
                onChange={(event) => set('document', formatCnpj(event.target.value))}
              />
            )}
          </Field>
        </div>
        <Field label="Endereço" error={problems.address}>
          {(field) => (
            <Input
              {...field}
              maxLength={300}
              placeholder="Rua, número, cidade/UF"
              autoComplete="off"
              value={form.address}
              onChange={(event) => set('address', event.target.value)}
            />
          )}
        </Field>
        <Field
          label="O período fecha em"
          hint={`${describe(form.closingDay)} O período de agora ${configured && !changed('closingDay') ? 'é' : 'seria'} ${formatPeriod(periodForDate(today, form.closingDay))}.`}
        >
          {(field) => (
            <Select
              {...field}
              className="max-w-56"
              value={form.closingDay}
              onChange={(event) => set('closingDay', Number(event.target.value))}
            >
              {CLOSING_DAYS.map((day) => (
                <option key={day} value={day}>
                  {day ? `Dia ${day}` : 'Último dia do mês'}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {error && !confirming && (
          <Alert tone="danger" live>
            {error.message}
          </Alert>
        )}
        <div className="flex justify-end">
          <Button
            type="submit"
            loading={busy && !confirming}
            disabled={configured && !changed('name', 'document', 'address', 'closingDay')}
          >
            Salvar
          </Button>
        </div>
      </form>
      {confirming && (
        <ConfirmDialog
          title="Pedir novas assinaturas?"
          confirmLabel="Salvar mesmo assim"
          busy={busy}
          error={error}
          onClose={() => setConfirming(false)}
          onConfirm={() => void save()}
        >
          <p>
            Nome, CNPJ e fechamento fazem parte do que foi assinado.{' '}
            <strong>
              {plural(signedCards, 'cartão já assinado vai', 'cartões já assinados vão')} pedir nova
              assinatura.
            </strong>
          </p>
        </ConfirmDialog>
      )}
    </Card>
  );
}

const describe = (closingDay: number) =>
  closingDay === 0
    ? 'O cartão vai do dia 1 ao último dia do mês.'
    : closingDay === 28
      ? 'O cartão vai do dia seguinte ao 28 até o dia 28 do outro mês.'
      : `O cartão vai do dia ${closingDay + 1} ao dia ${closingDay} do mês seguinte.`;

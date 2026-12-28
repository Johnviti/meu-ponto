import { useCallback, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import {
  formatMinutes,
  toLocal,
  type Cards,
  type ManagementScope,
  type PersonCard,
} from '@meuponto/shared';
import type { AppError, Result } from '@/lib/api';
import { formatDate, formatInstant, formatPeriod, formatReference, timeOf } from '@/lib/dates';
import { plural } from '@/lib/format';
import { Printed } from './print-page';
import { mapInTurns, summarizeTeam, type TeamRow } from './team-summary';
import { TimeCard } from './time-card';

const CARDS_AT_ONCE = 4;

interface TeamReport {
  list: Cards;
  cards: PersonCard[];
  author: string;
  generatedAt: string;
}

class Failure extends Error {
  constructor(readonly error: AppError) {
    super(error.message);
  }
}
const unwrap = <T,>(result: Result<T>): T => {
  if (!result.ok) throw new Failure(result.error);
  return result.data;
};

/** Todos os cartões ou nenhum: um relatório com gente faltando pareceria completo. */
async function loadReport(scope: ManagementScope, reference: string): Promise<Result<TeamReport>> {
  const { management, auth } = window.meuPonto;
  try {
    const session = unwrap(await auth.getSession());
    const list = unwrap(await management.cards({ scope, reference }));
    const people = list.people.filter((p) => p.status !== 'not_applicable');
    const cards = await mapInTurns(people, CARDS_AT_ONCE, async ({ id }) =>
      unwrap(await management.card({ scope, userId: id, reference })),
    );
    if (!cards.length)
      return { ok: false, error: { code: 'VALIDATION', message: 'Não há cartões neste período.' } };
    const generatedAt = new Date().toISOString();
    return { ok: true, data: { list, cards, author: session?.user.name ?? '', generatedAt } };
  } catch (error) {
    if (error instanceof Failure) return { ok: false, error: error.error };
    throw error;
  }
}

/** O período de toda a equipe em um documento: o resumo e, em seguida, o cartão de cada um. */
export function TeamPrintPage() {
  const { scope: wanted, reference = '' } = useParams();
  const scope = wanted === 'hr' ? 'hr' : 'team';
  const load = useCallback(() => loadReport(scope, reference), [scope, reference]);
  return (
    <Printed load={load}>
      {(report) => (
        <div className="team-report">
          <Summary scope={scope} report={report} />
          {report.cards.map((card) => (
            <TimeCard key={card.person.id} detail={card} />
          ))}
        </div>
      )}
    </Printed>
  );
}

function Summary({ scope, report }: { scope: ManagementScope; report: TeamReport }) {
  const { list, cards, author, generatedAt } = report;
  const { rows, totals, open } = summarizeTeam(cards);
  const { company } = cards[0]!.report;
  const period = { start: list.periodStart, end: list.periodEnd, reference: list.reference };
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  const generated = formatInstant(generatedAt, timeZone);
  const today = toLocal(new Date(generatedAt), timeZone).localDatetime;

  return (
    <article className="time-card team-summary">
      <h1>Relatório de Ponto {scope === 'hr' ? 'dos Colaboradores' : 'da Equipe'}</h1>
      <dl className="facts">
        <Fact label="Empresa">{company.name}</Fact>
        <Fact label="CNPJ">{company.document}</Fact>
        <Fact label="Período">{formatPeriod(period)}</Fact>
        <Fact label="Referência">{formatReference(list.reference)}</Fact>
        <Fact label="Abrangência">
          {scope === 'hr' ? 'todos os colaboradores' : `equipe de ${author}`} (
          {plural(rows.length, 'pessoa', 'pessoas')})
        </Fact>
        <Fact label="Gerado em">{generated}</Fact>
        {scope === 'hr' && <Fact label="Gerado por">{author}</Fact>}
      </dl>
      {open && (
        <p className="open">
          Período ainda em curso: vai até {formatDate(period.end)}. Os números são parciais, até{' '}
          {formatDate(today)}, e ninguém assinou ainda.
        </p>
      )}
      <table>
        <thead>
          <tr>
            <th className="person">Colaborador</th>
            <th>Matrícula</th>
            <th className="amount">Trabalhadas</th>
            <th className="amount">Previstas</th>
            <th className="amount">Banco</th>
            <th className="amount">Faltas</th>
            <th className="amount">A corrigir</th>
            <th className="amount">Pedidos</th>
            <th>Assinatura</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.id} className={index % 2 ? 'alt' : undefined}>
              <td className="person">{row.name}</td>
              <td>{row.registration}</td>
              <td className="amount">{formatMinutes(row.workedMinutes)}</td>
              <td className="amount">{formatMinutes(row.expectedMinutes)}</td>
              <td className="amount">{formatMinutes(row.bankMinutes)}</td>
              <td className="amount">{row.absences || '-'}</td>
              <td className="amount">{row.daysToFix || '-'}</td>
              <td className="amount">{row.pendingAdjustments || '-'}</td>
              <td className={row.status === 'outdated' ? 'signing' : undefined}>
                {signatureOf(row)}
              </td>
            </tr>
          ))}
          {rows.length > 1 && (
            <tr className="total">
              <td className="person">Total</td>
              <td />
              <td className="amount">{formatMinutes(totals.workedMinutes)}</td>
              <td className="amount">{formatMinutes(totals.expectedMinutes)}</td>
              <td />
              <td className="amount">{totals.absences}</td>
              <td className="amount">{totals.daysToFix}</td>
              <td className="amount">{totals.pendingAdjustments}</td>
              <td>{open ? '' : `${totals.signed} de ${rows.length} assinaram`}</td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="notes">
        Banco: saldo de horas no fim do período{open && ', até agora'}. Faltas: dias de trabalho sem
        nenhuma marcação. A corrigir: dias com marcação faltando ou fora de ordem. Pedidos:
        correções e justificativas que esperam decisão. O cartão de cada pessoa vem nas próximas
        páginas.
      </p>
    </article>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}:</dt> <dd>{children}</dd>
    </div>
  );
}

function signatureOf({ status, signedAt }: TeamRow): string {
  if (status === 'open') return 'Em aberto';
  if (status === 'signed' && signedAt)
    return `Assinado em ${formatDate(signedAt)} ${timeOf(signedAt)}`;
  return status === 'outdated' ? 'Mudou depois de assinado: assinar de novo' : 'Falta assinar';
}

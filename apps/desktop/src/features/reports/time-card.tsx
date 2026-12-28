import { Fragment, type ReactNode } from 'react';
import { addDays, formatMinutes, SIGNATURE_STATEMENT } from '@meuponto/shared';
import type { ReportDetail } from '@/lib/api';
import { formatDate, formatPeriod, formatReference, timeOf, weekdayShort } from '@/lib/dates';
import { justificationOf, linesOf, marksOf, notesOf } from './time-card-rows';

/** O que o documento usa; o cartão visto pelo gestor ou pelo RH não tem o resto. */
export type TimeCardContent = Pick<ReportDetail, 'report' | 'status' | 'signature'>;

/** O documento "Cartão de Ponto": o mesmo na tela, na impressão e no PDF. */
export function TimeCard({ detail }: { detail: TimeCardContent }) {
  const { report } = detail;
  const { period, company, user, bank } = report;
  const notes = notesOf(report);

  return (
    <article
      className="time-card"
      aria-label={`Cartão de ponto ${formatReference(period.reference)}`}
    >
      <h1>Cartão de Ponto</h1>
      <Facts
        items={[
          ['Referência', formatReference(period.reference)],
          ['Período', formatPeriod(period)],
        ]}
      />
      <Facts
        items={[
          ['Empresa', company.name],
          ['CNPJ', company.document],
          ['Endereço', company.address],
        ]}
      />
      <Facts
        items={[
          ['Colaborador', user.name],
          ['Matrícula', user.registration],
          ['Cargo', user.jobTitle],
          ['Unidade', user.department],
          ['Data de admissão', formatDate(user.admissionDate)],
          ['Jornadas', report.schedules.join('; ')],
        ]}
      />

      <table>
        <thead>
          <tr>
            <th className="date">Data</th>
            <th>Dia</th>
            <th>Jor</th>
            <th>Marcações</th>
            <th>Ocorrência</th>
            <th className="amount">Qtde</th>
            <th className="reason">Justificativa</th>
          </tr>
        </thead>
        <tbody>
          {report.days.map((day, index) => {
            const lines = linesOf(day);
            return (
              <Fragment key={day.date}>
                {lines.map((line, i) => (
                  <tr key={i} className={index % 2 ? 'alt' : undefined}>
                    <td className="date">{i === 0 && formatDate(day.date)}</td>
                    <td>{i === 0 && weekdayShort(day.date)}</td>
                    <td>{i === 0 && (day.scheduleCode ?? '')}</td>
                    <td>{i === 0 && marksOf(day)}</td>
                    <td>{line.occurrence}</td>
                    <td className="amount">{line.amount}</td>
                    {i === 0 && (
                      <td className="reason" rowSpan={lines.length}>
                        {justificationOf(day)}
                      </td>
                    )}
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>

      {notes.adjusted.length > 0 && <p className="notes">* {notes.adjusted.join(' | ')}</p>}
      {notes.voided.length > 0 && (
        <p className="notes">Marcações anuladas: {notes.voided.join(' | ')}</p>
      )}

      <div className="closing">
        <div className="summaries">
          <Summary
            title="Total"
            items={[
              ['Crédito Banco de Horas', formatMinutes(bank.creditMinutes)],
              ['Débito Banco de Horas', formatMinutes(bank.debitMinutes)],
            ]}
          />
          <Summary
            title="Resumo Banco de Horas"
            items={[
              ['Saldo inicial', formatMinutes(bank.initialMinutes)],
              ['Crédito', formatMinutes(bank.creditMinutes)],
              ['Débito', formatMinutes(bank.debitMinutes)],
              ['Saldo final', formatMinutes(bank.finalMinutes)],
            ]}
          />
        </div>
        <Signature detail={detail} />
      </div>
    </article>
  );
}

function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="facts">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}:</dt> <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Summary({ title, items }: { title: string; items: [string, string][] }) {
  return (
    <section className="summary">
      <h2>{title}</h2>
      <dl>
        {items.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Signature({ detail }: { detail: TimeCardContent }) {
  const { signature, status, report } = detail;
  const { user, period } = report;
  const signedAt = (s: NonNullable<typeof signature>) =>
    `${formatDate(s.localDatetime).replace(/\d{2}(\d{2})$/, '$1')} ${timeOf(s.localDatetime)}`;

  return (
    <section className="signature">
      <p>{SIGNATURE_STATEMENT}</p>
      {status === 'signed' && signature ? (
        <div className="stamp">
          <p>Assinado digitalmente em {signedAt(signature)}</p>
          <p>
            Código de verificação: <strong>{signature.id.toUpperCase()}</strong>
          </p>
          <p>
            Assinado por: {user.registration} - {user.name.toUpperCase()}
          </p>
        </div>
      ) : (
        <div className="stamp">
          <p>
            <strong>
              {status === 'open'
                ? `Período em curso: assinatura a partir de ${formatDate(addDays(period.end, 1))}`
                : 'Aguardando assinatura do colaborador'}
            </strong>
          </p>
          {status === 'outdated' && signature && (
            <p>
              A assinatura de {signedAt(signature)} (código {signature.id.toUpperCase()}) não vale
              mais: o cartão mudou depois dela.
            </p>
          )}
        </div>
      )}
      <p className="line">Colaborador</p>
    </section>
  );
}

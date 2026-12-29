import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import type { Setup } from '@meuponto/shared';
import { Alert } from '@/components/ui/alert';
import { buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useSession } from '@/hooks/use-session';
import { useSetup } from '@/hooks/use-setup';
import { cn } from '@/lib/cn';

interface Step {
  done: boolean;
  title: string;
  text: string;
  action: string;
  to: string;
}

const stepsOf = (setup: Setup, tracksTime: boolean): Step[] => [
  {
    done: setup.company,
    title: 'Dados da empresa',
    text: 'Nome, CNPJ, endereço e o dia em que o período fecha.',
    action: 'Preencher a empresa',
    to: '/rh/empresa',
  },
  {
    done: setup.ownProfile,
    title: 'O seu cadastro',
    text: 'Matrícula, cargo e data de admissão.',
    action: 'Completar o meu cadastro',
    to: '/rh/acessos?eu=1',
  },
  ...(tracksTime
    ? [
        {
          done: setup.ownSchedule,
          title: 'A sua jornada',
          text: 'Os horários de entrada, almoço e saída, para o seu ponto ser calculado.',
          action: 'Definir a minha jornada',
          to: '/rh/acessos?eu=1',
        },
      ]
    : []),
  {
    done: setup.holidays,
    title: 'Feriados do ano',
    text: 'Os nacionais entram de uma vez. Sem eles, o dia contaria como falta.',
    action: 'Cadastrar os feriados',
    to: '/rh/calendario',
  },
  {
    done: setup.people,
    title: 'Cadastrar a equipe',
    text: 'Cada pessoa recebe um usuário e uma senha inicial.',
    action: 'Cadastrar uma pessoa',
    to: '/rh/acessos?novo=1',
  },
];

/** No topo da visão do RH enquanto a implantação não termina. */
export function SetupGuide() {
  const { tracksTime } = useSession().session;
  const { setup, incomplete } = useSetup();
  if (!setup || !incomplete) return null;
  const steps = stepsOf(setup, tracksTime);
  const next = steps.find((s) => !s.done);
  const done = steps.filter((s) => s.done).length;
  return (
    <Card aria-labelledby="setup-title">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="setup-title" className="text-lg font-bold text-navy">
          Vamos deixar tudo pronto
        </h2>
        <p className="tabular text-[13px] text-muted">
          {done} de {steps.length} {done === 1 ? 'feito' : 'feitos'}
        </p>
      </div>
      <p className="mt-1 text-[13px] text-muted">
        Só na primeira vez. Dá para parar e continuar depois.
      </p>
      <ol className="mt-3 divide-y divide-line">
        {steps.map((step, index) => (
          <li key={step.title} className="flex items-center gap-4 py-3">
            <span
              aria-hidden
              className={cn(
                'flex size-8 shrink-0 items-center justify-center rounded-full text-[13px] font-bold',
                step.done && 'bg-success-tint text-success-ink',
                step === next && 'bg-navy text-white',
                !step.done && step !== next && 'bg-lilac text-lilac-ink',
              )}
            >
              {step.done ? <Check className="size-4" /> : index + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className={cn('text-sm font-semibold', step.done ? 'text-muted' : 'text-navy')}>
                {step.title}
                {step.done && <span className="sr-only"> (feito)</span>}
              </p>
              {!step.done && <p className="text-[13px] text-muted">{step.text}</p>}
            </div>
            {step === next && (
              <Link to={step.to} className={buttonVariants()}>
                {step.action} <ArrowRight className="size-4" aria-hidden />
              </Link>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** Nas outras telas, um lembrete curto do que ainda impede o uso normal. */
export function SetupReminder() {
  const { setup, urgent } = useSetup();
  if (!setup || !urgent) return null;
  const missing = [
    !setup.company && 'os dados da empresa',
    !setup.ownSchedule && 'a sua jornada',
  ].filter(Boolean);
  return (
    <Alert
      tone="primary"
      action={
        <Link to="/rh" className={buttonVariants({ size: 'sm' })}>
          Ver o que falta
        </Link>
      }
    >
      <strong>Falta pouco para começar.</strong> Cadastre {missing.join(' e ')}.
    </Alert>
  );
}

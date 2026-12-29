import { useEffect, useId, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DeskIllustration } from '@/components/desk-illustration';
import { Button } from '@/components/ui/button';
import { useSession } from '@/hooks/use-session';
import { cn } from '@/lib/cn';
import { place, spotlight, type Box } from './place';
import { Practice } from './practice';
import { nextStep, type TourStep } from './steps';

/** Quanto esperar a tela carregar antes de mostrar o passo sem destaque. */
const PATIENCE_MS = 1500;

const byName = (name?: string) =>
  name ? document.querySelector<HTMLElement>(`[data-tour="${name}"]`) : null;
const targetOf = (step: TourStep) => byName(step.target) ?? byName(step.otherwise);

/**
 * Tour por cima da tela de verdade. O <dialog> modal deixa o aplicativo inerte: durante o tour não
 * há como marcar ponto nem decidir nada sem querer. Só os passos de clique repassam o clique.
 */
export function Tour({ steps, onClose }: { steps: TourStep[]; onClose: () => void }) {
  const { user } = useSession().session;
  const [index, setIndex] = useState(0);
  const step = steps[index]!;
  const last = index === steps.length - 1;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  /** Por onde a pessoa passou, para "Voltar" reabrir até as páginas internas. */
  const [trail, setTrail] = useState<{ index: number; pathname: string }[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const [layout, setLayout] = useState<Layout>({ step: null, spot: null, card: null });
  const titleId = useId();
  const textId = useId();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  useEffect(() => primary.current?.focus(), [index]);
  useEffect(() => follow(step, card, setLayout), [step]);

  // Enquanto a tela do passo carrega, avançar pularia o que ela ainda vai mostrar.
  const ready = layout.step === step && layout.card !== null;

  const advance = () => {
    if (!ready) return;
    if (last) return onClose();
    const element = step.click ? targetOf(step) : null;
    element?.click();
    const next = nextStep(steps, index, element !== null);
    const { path } = steps[next]!;
    if (path && path !== pathname && !element) void navigate(path);
    setTrail([...trail, { index, pathname }]);
    setIndex(next);
  };
  const back = () => {
    const previous = trail.at(-1);
    if (!previous) return;
    if (previous.pathname !== pathname) void navigate(previous.pathname);
    setTrail(trail.slice(0, -1));
    setIndex(previous.index);
  };

  const { spot } = layout;
  const welcome = index === 0 && !step.target;
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      aria-describedby={textId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (!dialog.current?.open) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight') advance();
        if (event.key === 'ArrowLeft') back();
      }}
      className="fixed inset-0 m-0 size-full max-h-none max-w-none overflow-hidden bg-transparent text-ink backdrop:bg-transparent print:hidden"
    >
      {spot ? (
        <div
          aria-hidden
          style={spot}
          className="absolute rounded-[18px] shadow-[0_0_0_200vmax_rgb(18_23_45/0.55)] transition-all duration-200"
        />
      ) : (
        <div aria-hidden className="absolute inset-0 bg-navy/55" />
      )}
      {spot && step.click && (
        // O aplicativo está inerte por baixo; o mouse clica aqui, o teclado usa o botão do cartão.
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          data-tour-hotspot
          style={spot}
          onClick={advance}
          className="absolute animate-pulse rounded-[18px] ring-4 ring-primary"
        />
      )}
      <div
        ref={card}
        aria-busy={!ready}
        style={layout.card ?? undefined}
        className={cn(
          'absolute max-h-[calc(100vh-32px)] overflow-y-auto rounded-card bg-white p-5 shadow-[0_8px_40px_rgb(18_23_45/0.35)] ring-1 ring-line transition-opacity',
          welcome ? 'w-[440px]' : 'w-[348px]',
          !layout.card && 'opacity-0',
        )}
      >
        {welcome && (
          <DeskIllustration username={user.username} className="mx-auto mb-3 h-auto w-72" />
        )}
        <div aria-live="polite">
          <h2 id={titleId} className="text-lg leading-6 font-bold text-navy">
            {step.title}
          </h2>
          <p id={textId} className="mt-1.5 text-[13.5px] leading-5 text-muted">
            {step.text}
          </p>
        </div>
        {step.practice && <Practice />}
        <div
          role="progressbar"
          aria-label="Progresso do tour"
          aria-valuemin={1}
          aria-valuemax={steps.length}
          aria-valuenow={index + 1}
          className="mt-4 h-1 rounded-full bg-chart-track"
        >
          <div
            className="h-full rounded-full bg-chart-3 transition-all"
            style={{ width: `${((index + 1) / steps.length) * 100}%` }}
          />
        </div>
        <div className="mt-3 flex items-center gap-2">
          {!last && (
            <Button variant="ghost" size="sm" className="-ml-3" onClick={onClose}>
              Pular tour
            </Button>
          )}
          <span className="flex-1" />
          {trail.length > 0 && (
            <Button variant="outline" size="sm" onClick={back}>
              Voltar
            </Button>
          )}
          <Button ref={primary} size="sm" onClick={advance}>
            {welcome ? 'Começar' : last ? 'Concluir' : step.click ? 'Abrir' : 'Próximo'}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

interface Layout {
  /** O passo para o qual isto foi calculado; o cartão fica onde estava até o próximo ficar pronto. */
  step: TourStep | null;
  spot: Box | null;
  card: { top: number; left: number } | null;
}

/** Acompanha o elemento a cada quadro: a tela ainda pode carregar, rolar ou mudar de tamanho. */
function follow(
  step: TourStep,
  card: { current: HTMLElement | null },
  onChange: (layout: Layout) => void,
): () => void {
  const started = performance.now();
  let shown: HTMLElement | null = null;
  let last = '';
  let frame = 0;

  const update = () => {
    frame = requestAnimationFrame(update);
    if (!card.current) return;
    const view = { width: innerWidth, height: innerHeight };
    const target = targetOf(step);
    let spot: Box | null = null;
    if (target) {
      if (target !== shown) {
        // Uma lista comprida que já começa à vista fica onde está, com os filtros acima dela.
        const { top, height } = target.getBoundingClientRect();
        const tall = height > view.height * 0.6;
        if (!tall || top < 0 || top > view.height / 2)
          target.scrollIntoView({ block: tall ? 'start' : 'center' });
        shown = target;
      }
      spot = spotlight(target.getBoundingClientRect(), view);
    }
    const waiting = !spot && !!step.target && performance.now() - started < PATIENCE_MS;
    const size = { width: card.current.offsetWidth, height: card.current.offsetHeight };
    const layout = { step, spot, card: waiting ? null : place(spot, size, view) };
    const key = JSON.stringify([layout.spot, layout.card]);
    if (key === last) return;
    last = key;
    onChange(layout);
  };
  update();
  return () => cancelAnimationFrame(frame);
}

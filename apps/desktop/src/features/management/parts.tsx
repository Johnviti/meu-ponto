import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw, Search } from 'lucide-react';
import type { Person } from '@meuponto/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { formatPeriod, formatReference } from '@/lib/dates';
import { initials } from '@/lib/format';

export function PersonCell({ person, self }: { person: Person; self?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-lilac text-xs font-bold text-lilac-ink"
      >
        {initials(person.name)}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold text-navy" title={person.name}>
          {person.name}
          {self && (
            <Badge tone="primary" className="ml-2">
              Você
            </Badge>
          )}
        </span>
        <span className="block truncate text-xs text-muted">
          {[person.jobTitle, person.registration && `Matrícula ${person.registration}`]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
    </span>
  );
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Nome, matrícula, cargo ou área, sem diferenciar acentos. */
export const matches = (person: Person, search: string): boolean => {
  const text = plain(
    [person.name, person.registration, person.jobTitle, person.department].join(' '),
  );
  return plain(search)
    .split(/\s+/)
    .every((word) => text.includes(word));
};

export function SearchBox(props: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="relative w-64 max-w-full">
      <Search
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
        aria-hidden
      />
      <Input
        type="search"
        aria-label="Buscar pessoa"
        placeholder="Buscar pessoa"
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        className="border-transparent pl-9 shadow-card"
      />
    </div>
  );
}

export interface Tile<K extends string> {
  key: K;
  label: string;
  count: number;
  hint?: string | undefined;
  dot: string;
}

/** Números que também filtram a lista logo abaixo. */
export function Tiles<K extends string>(props: {
  label: string;
  tiles: Tile<K>[];
  selected: K | null;
  onSelect: (key: K | null) => void;
}) {
  return (
    <div
      role="group"
      aria-label={props.label}
      data-tour="tiles"
      className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3"
    >
      {props.tiles.map(({ key, label, count, hint, dot }) => {
        const selected = props.selected === key;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={selected}
            onClick={() => props.onSelect(selected ? null : key)}
            className={cn(
              'flex flex-col items-start rounded-card bg-white px-5 py-4 text-left shadow-card outline-2 -outline-offset-2 transition-colors hover:bg-lilac-soft',
              selected ? 'outline-primary' : 'outline-transparent',
            )}
          >
            <span className="flex items-center gap-2 text-[13px] font-semibold text-muted">
              <span aria-hidden className={cn('size-2 rounded-full', dot)} />
              {label}
            </span>
            <span className="tabular mt-1 block text-[28px] leading-9 font-bold text-navy">
              {count}
            </span>
            <span className="block min-h-4 text-xs text-muted">{hint}</span>
          </button>
        );
      })}
    </div>
  );
}

export function PeriodPicker(props: {
  reference: string;
  period: { start: string; end: string } | null;
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
}) {
  const { reference, period, onPrevious, onNext } = props;
  return (
    <div
      role="group"
      aria-label="Período"
      className="flex items-center gap-1 rounded-control bg-white px-1 py-0.5 shadow-card"
    >
      <Step label="Período anterior" onClick={onPrevious}>
        <ChevronLeft className="size-5" aria-hidden />
      </Step>
      <div className="w-44 text-center leading-tight" aria-live="polite">
        <p className="tabular text-[13px] font-semibold text-navy">
          Cartão {formatReference(reference)}
        </p>
        <p className="tabular text-[11px] text-muted">
          {period ? formatPeriod({ reference, ...period }) : '...'}
        </p>
      </div>
      <Step label="Próximo período" onClick={onNext}>
        <ChevronRight className="size-5" aria-hidden />
      </Step>
    </div>
  );
}

function Step(props: { label: string; onClick: (() => void) | null; children: ReactNode }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="px-1.5"
      aria-label={props.label}
      title={props.label}
      disabled={!props.onClick}
      onClick={() => props.onClick?.()}
    >
      {props.children}
    </Button>
  );
}

export function RefreshButton(props: { at: string | null; loading: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      disabled={props.loading}
      className="flex h-10 items-center gap-2 rounded-control px-3 text-[13px] font-semibold text-muted hover:text-navy disabled:cursor-default"
    >
      <RefreshCw className={cn('size-4', props.loading && 'animate-spin')} aria-hidden />
      {props.loading ? 'Atualizando' : 'Atualizar'}
      {props.at && <span className="tabular font-normal">às {props.at}</span>}
    </button>
  );
}

export const thClass = 'py-2.5 pr-3 font-semibold';
export const theadClass = 'bg-lilac text-xs text-lilac-ink';

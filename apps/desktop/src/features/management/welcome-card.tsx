import { toLocal, type OverviewPerson } from '@meuponto/shared';
import { DeskIllustration } from '@/components/desk-illustration';
import { useTimezone } from '@/hooks/use-dashboard';
import { useNow } from '@/hooks/use-now';
import { useSession } from '@/hooks/use-session';
import { formatLongDate, greeting } from '@/lib/dates';
import { plural } from '@/lib/format';

/** O início de quem só gerencia: sem a marcação de ponto, é aqui que a pessoa é recebida. */
export function WelcomeCard({ people }: { people: OverviewPerson[] }) {
  const { user } = useSession().session;
  const { localDatetime } = toLocal(useNow(), useTimezone());
  const working = people.filter((p) => p.today.situation === 'working').length;
  return (
    <section
      aria-label="Boas-vindas"
      className="relative flex min-h-44 items-center overflow-hidden rounded-card bg-linear-to-r from-lilac to-[#e6e8fd] px-6 py-8"
    >
      <DeskIllustration
        username={user.username}
        className="absolute right-6 bottom-0 h-[164px] w-auto"
      />
      <div className="relative max-w-[65%]">
        <h2 className="text-2xl leading-8 font-bold tracking-tight text-navy">
          {greeting(localDatetime)}, {user.name.split(' ')[0]}
        </h2>
        <p className="mt-1 text-[13px] text-muted">
          {formatLongDate(localDatetime.slice(0, 10))} ·{' '}
          {working
            ? plural(working, 'pessoa trabalhando agora', 'pessoas trabalhando agora')
            : 'ninguém trabalhando agora'}
        </p>
      </div>
    </section>
  );
}

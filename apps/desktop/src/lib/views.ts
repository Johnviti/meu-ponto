import {
  Building2,
  CalendarDays,
  CalendarOff,
  ClipboardCheck,
  Clock,
  ContactRound,
  FileSignature,
  House,
  Inbox,
  LayoutDashboard,
  RefreshCw,
  Settings,
  ShieldCheck,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import type { ManagementScope, Role } from '@meuponto/shared';
import type { Session } from './api';

export type ViewKey = 'employee' | ManagementScope;

interface Page {
  to: string;
  label: string;
  icon: LucideIcon;
  title: string;
  subtitle: string;
}
interface View {
  key: ViewKey;
  label: string;
  icon: LucideIcon;
  /** null: quem bate ponto. */
  role: Role | null;
  /** A primeira é a página inicial da visão. */
  pages: [Page, ...Page[]];
}

type Views = [View, ...View[]];

const SETTINGS: Page = {
  to: '/preferencias',
  label: 'Preferências',
  icon: Settings,
  title: 'Preferências',
  subtitle: 'Aplicativo e conta',
};

/** Cada visão é um aplicativo à parte: menu próprio, sem misturar o ponto da pessoa com o dos outros. */
const VIEWS: Views = [
  {
    key: 'employee',
    label: 'Meu ponto',
    icon: Clock,
    role: null,
    pages: [
      { to: '/', label: 'Início', icon: House, title: 'Início', subtitle: '' },
      {
        to: '/historico',
        label: 'Histórico',
        icon: CalendarDays,
        title: 'Histórico',
        subtitle: 'Confira cada dia e peça correções',
      },
      {
        to: '/cartoes',
        label: 'Cartões',
        icon: FileSignature,
        title: 'Cartões de ponto',
        subtitle: 'Um por mês, para conferir e assinar',
      },
      {
        to: '/sincronizacao',
        label: 'Sincronização',
        icon: RefreshCw,
        title: 'Sincronização',
        subtitle: 'O que já está no servidor e o que falta enviar',
      },
      SETTINGS,
    ],
  },
  {
    key: 'team',
    label: 'Minha equipe',
    icon: UsersRound,
    role: 'manager',
    pages: [
      {
        to: '/equipe',
        label: 'Equipe',
        icon: LayoutDashboard,
        title: 'Minha equipe',
        subtitle: 'Quem está trabalhando agora e como vai o período',
      },
      {
        to: '/equipe/solicitacoes',
        label: 'Solicitações',
        icon: Inbox,
        title: 'Solicitações da equipe',
        subtitle: 'Correções e justificativas que esperam a sua decisão',
      },
      {
        to: '/equipe/cartoes',
        label: 'Cartões',
        icon: FileSignature,
        title: 'Cartões da equipe',
        subtitle: 'Quem já assinou e quem falta, em cada período',
      },
    ],
  },
  {
    key: 'hr',
    label: 'RH',
    icon: ShieldCheck,
    role: 'hr',
    pages: [
      {
        to: '/rh',
        label: 'Visão geral',
        icon: LayoutDashboard,
        title: 'Recursos Humanos',
        subtitle: 'Todos os colaboradores, agora e no período',
      },
      {
        to: '/rh/solicitacoes',
        label: 'Solicitações',
        icon: Inbox,
        title: 'Solicitações',
        subtitle: 'Correções e justificativas de todos os colaboradores',
      },
      {
        to: '/rh/cartoes',
        label: 'Cartões',
        icon: FileSignature,
        title: 'Cartões de ponto',
        subtitle: 'Acompanhe as assinaturas de cada período',
      },
      {
        to: '/rh/conferencia',
        label: 'Conferência',
        icon: ClipboardCheck,
        title: 'Conferência de marcações',
        subtitle: 'Marcações aceitas que merecem um segundo olhar',
      },
      {
        to: '/rh/acessos',
        label: 'Pessoas',
        icon: ContactRound,
        title: 'Pessoas e acessos',
        subtitle: 'Cadastro, jornada, papéis e a quem cada pessoa responde',
      },
      {
        to: '/rh/calendario',
        label: 'Calendário',
        icon: CalendarOff,
        title: 'Feriados e ausências',
        subtitle: 'Dias em que não se espera marcação: feriados, férias, atestados e folgas',
      },
      {
        to: '/rh/empresa',
        label: 'Empresa',
        icon: Building2,
        title: 'Empresa',
        subtitle: 'O que sai no cartão de ponto e quando o período fecha',
      },
    ],
  },
];

export const viewBase = (scope: ManagementScope): string => (scope === 'team' ? '/equipe' : '/rh');

const under = (pathname: string, base: string) =>
  pathname === base || pathname.startsWith(`${base}/`);

/**
 * As visões da pessoa; a primeira é a que abre. Quem não bate ponto não tem "Meu ponto", e as
 * preferências, que ficam nela, passam para o menu de cada visão de gestão.
 */
export function viewsFor({ roles, tracksTime }: Pick<Session, 'roles' | 'tracksTime'>): Views {
  const managing = VIEWS.filter((v) => v.role && roles.includes(v.role));
  if (tracksTime) return [VIEWS[0], ...managing];
  const [first, ...rest] = managing.map((view): View => {
    const settings = { ...SETTINGS, to: `${view.pages[0].to}${SETTINGS.to}` };
    return { ...view, pages: [...view.pages, settings] };
  });
  return first
    ? [first, ...rest]
    : [{ ...VIEWS[0], label: 'Conta', icon: Settings, pages: [SETTINGS] }];
}

/** As preferências no menu desta visão ou, para quem bate ponto, em "Meu ponto". */
export const settingsPath = ({ pages }: View): string =>
  pages.find((p) => p.to.endsWith(SETTINGS.to))?.to ?? SETTINGS.to;

export const viewAt = (pathname: string, views: Views): View =>
  views.find((v) => v.role && under(pathname, v.pages[0].to)) ?? views[0];

/** A página do menu em que o endereço está; páginas internas contam para a que leva a elas. */
export function pageAt(pathname: string, views: Views): Page {
  const { pages } = viewAt(pathname, views);
  return pages.slice(1).find((p) => under(pathname, p.to)) ?? pages[0];
}

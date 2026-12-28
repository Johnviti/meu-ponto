import {
  CalendarDays,
  ClipboardCheck,
  Clock,
  FileSignature,
  House,
  Inbox,
  KeyRound,
  LayoutDashboard,
  RefreshCw,
  Settings,
  ShieldCheck,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import type { ManagementScope, Role } from '@meuponto/shared';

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
  /** null: todos têm. */
  role: Role | null;
  /** A primeira é a página inicial da visão. */
  pages: [Page, ...Page[]];
}

/** Cada visão é um aplicativo à parte: menu próprio, sem misturar o ponto da pessoa com o dos outros. */
export const VIEWS: View[] = [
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
      {
        to: '/preferencias',
        label: 'Preferências',
        icon: Settings,
        title: 'Preferências',
        subtitle: 'Aplicativo, servidor e conta',
      },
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
        label: 'Acessos',
        icon: KeyRound,
        title: 'Papéis e equipes',
        subtitle: 'Quem é gestor, quem é do RH e quem responde a quem',
      },
    ],
  },
];

export const viewBase = (scope: ManagementScope): string => (scope === 'team' ? '/equipe' : '/rh');

const under = (pathname: string, base: string) =>
  pathname === base || pathname.startsWith(`${base}/`);

export const viewAt = (pathname: string): View =>
  VIEWS.find((v) => v.role && under(pathname, v.pages[0].to)) ?? VIEWS[0]!;

/** A página do menu em que o endereço está; páginas internas contam para a que leva a elas. */
export function pageAt(pathname: string): Page {
  const { pages } = viewAt(pathname);
  return pages.slice(1).find((p) => under(pathname, p.to)) ?? pages[0];
}

import type { ViewKey } from '../../lib/views';

export interface TourStep {
  title: string;
  text: string;
  /** data-tour do que fica em destaque. Sem ele, o cartão aparece no centro. */
  target?: string;
  /** Usado quando o primeiro não está na tela (ex.: cartão já assinado). */
  otherwise?: string;
  /** Avançar clica no destaque: é a própria tela que leva ao próximo passo. */
  click?: boolean;
  /** Página do menu em que o passo acontece. */
  path?: string;
  /** Página aberta pelo clique anterior; sem ter no que clicar, os passos dela são pulados. */
  inner?: boolean;
  /** Marcação de ponto de mentira dentro do cartão. */
  practice?: boolean;
}

const open = (path: string, label: string, text: string): TourStep => ({
  title: `Abra ${label}`,
  text,
  target: `nav:${path}`,
  click: true,
});

const EMPLOYEE: TourStep[] = [
  {
    path: '/',
    title: 'Boas-vindas ao Meu Ponto Certo',
    text: 'Vamos passar juntos por todas as telas. Leva uns dois minutos, e nada do que você fizer aqui registra ponto de verdade.',
  },
  {
    path: '/',
    title: 'Marque o ponto aqui',
    text: 'O botão escuro mostra sempre a próxima marcação do dia, com ou sem internet. Treine uma jornada inteira:',
    target: 'punch',
    practice: true,
  },
  {
    path: '/',
    title: 'O que espera por você',
    text: 'Cartão para assinar, dia com marcação esquecida e registros por enviar. Cada quadro leva direto ao lugar de resolver.',
    target: 'shortcuts',
  },
  {
    path: '/',
    title: 'Marcações de hoje',
    text: 'Confira os horários e se cada um já chegou ao servidor. "Sincronizado" quer dizer que está tudo certo.',
    target: 'today',
  },
  {
    path: '/',
    title: 'Banco de horas',
    text: 'O saldo do período, com o que entrou de crédito e de débito, e o dia em que o período fecha.',
    target: 'bank',
  },
  {
    path: '/',
    title: 'Conexão sempre à vista',
    text: 'Sem internet, continue marcando: tudo fica salvo neste computador e é enviado quando ela voltar. Um aviso grande aparece enquanto faltar enviar.',
    target: 'connection',
  },
  open('/historico', 'o Histórico', 'É onde ficam todos os seus dias. Clique no menu em destaque.'),
  {
    path: '/historico',
    title: 'Seus dias, um a um',
    text: 'Esqueceu uma marcação ou errou o horário? Use o botão no fim da linha para pedir a correção ou justificar o dia. O pedido vai para o seu gestor ou para o RH.',
    target: 'history-days',
  },
  open(
    '/cartoes',
    'os Cartões',
    'Todo mês você confere e assina o seu cartão de ponto. Clique para ver.',
  ),
  {
    path: '/cartoes',
    title: 'Abra um cartão',
    text: 'Cada linha é um mês. Quando houver um para assinar, o botão diz "Conferir e assinar". Clique para abrir.',
    target: 'card-sign',
    otherwise: 'card-open',
    click: true,
  },
  {
    inner: true,
    title: 'Confira e assine',
    text: 'Leia o cartão, marque que conferiu e assine com a sua senha. Se algo mudar depois, o aplicativo pede uma nova assinatura. Aqui também dá para salvar em PDF.',
    target: 'report-sign',
    otherwise: 'report-status',
  },
  open(
    '/sincronizacao',
    'a Sincronização',
    'Para saber o que já está no servidor. Clique no menu.',
  ),
  {
    path: '/sincronizacao',
    title: 'O que falta enviar',
    text: 'O envio é automático. Se quiser adiantar, use "Sincronizar agora". Itens com problema aparecem logo abaixo, com o motivo.',
    target: 'sync-status',
  },
  {
    path: '/sincronizacao',
    title: 'Seu backup',
    text: 'Além do servidor, cada registro seu é copiado para uma pasta só sua neste computador.',
    target: 'backup',
  },
  open('/preferencias', 'as Preferências', 'A última tela. Clique no menu.'),
  {
    path: '/preferencias',
    title: 'Do seu jeito',
    text: 'Abra o Meu Ponto Certo junto com o Windows e escolha com quanta antecedência quer ser lembrado de marcar.',
    target: 'settings-app',
  },
  {
    path: '/preferencias',
    title: 'Pronto, você conhece tudo',
    text: 'Quando quiser rever este tour, é só voltar aqui.',
    target: 'settings-tour',
  },
];

const welcome = (text: string, tracksTime: boolean): Pick<TourStep, 'text' | 'target'> =>
  tracksTime
    ? {
        text: `${text} O seu próprio ponto continua em "Meu ponto": troque de visão por este menu.`,
        target: 'views',
      }
    : { text: `${text} Vamos passar juntos por cada tela, e nada será alterado.` };

const FAREWELL: TourStep = {
  title: 'É isso!',
  text: 'Para rever este tour, vá em Preferências, na visão "Meu ponto".',
};

/** Quem não bate ponto tem as preferências na própria visão de gestão. */
const ownSettings = (path: string): TourStep[] => [
  open(path, 'as Preferências', 'A última tela. Clique no menu.'),
  {
    path,
    title: 'Do seu jeito',
    text: 'Escolha se o Meu Ponto Certo abre junto com o Windows e se continua na bandeja ao fechar.',
    target: 'settings-app',
  },
  {
    path,
    title: 'Pronto, você conhece tudo',
    text: 'Quando quiser rever este tour, é só voltar aqui.',
    target: 'settings-tour',
  },
];

function managed(scope: 'team' | 'hr', tracksTime: boolean): TourStep[] {
  const team = scope === 'team';
  const base = team ? '/equipe' : '/rh';
  return [
    {
      path: base,
      title: team ? 'Esta é a sua equipe' : 'Esta é a visão do RH',
      ...welcome(
        team
          ? 'Aqui você acompanha quem responde a você.'
          : 'Aqui você acompanha todos os colaboradores.',
        tracksTime,
      ),
    },
    {
      path: base,
      title: 'Como está todo mundo agora',
      text: 'Quem trabalha, quem está no almoço e quem ainda não marcou a entrada. Clicar em um número filtra a lista.',
      target: 'tiles',
    },
    {
      path: base,
      title: 'Abra o cartão de alguém',
      text: 'A lista mostra as marcações do dia, as horas, o banco e o que pede atenção. Clique em "Cartão" para ver uma pessoa por inteiro.',
      target: 'person-open',
      click: true,
    },
    {
      inner: true,
      title: 'O cartão de cada pessoa',
      text:
        'O resumo do período ao lado do documento completo. Troque de mês lá em cima ou salve em PDF.' +
        (base === '/rh'
          ? ' Alguém esqueceu de marcar? "Ajustar um dia" acerta na hora, com o motivo.'
          : ''),
      target: 'person-summary',
    },
    open(
      `${base}/solicitacoes`,
      'as Solicitações',
      'Os pedidos de correção e as justificativas chegam aqui. Clique no menu.',
    ),
    {
      path: `${base}/solicitacoes`,
      title: 'Aprovar ou recusar',
      text: 'Cada pedido mostra o que muda, o motivo e as marcações do dia. O cartão só muda depois da decisão, e recusar exige explicar o porquê.',
      target: 'requests',
    },
    open(`${base}/cartoes`, 'os Cartões', 'Para acompanhar as assinaturas do mês. Clique no menu.'),
    {
      path: `${base}/cartoes`,
      title: 'Quem já assinou',
      text: 'Escolha o período e veja quem assinou, quem falta e quem precisa assinar de novo. "Relatório em PDF" junta o resumo e o cartão de todos em um arquivo.',
      target: 'cards-people',
    },
    ...(team ? [] : HR_ONLY),
    ...(tracksTime ? [FAREWELL] : ownSettings(`${base}/preferencias`)),
  ];
}

const HR_ONLY: TourStep[] = [
  open('/rh/conferencia', 'a Conferência', 'Só o RH tem esta tela. Clique no menu.'),
  {
    path: '/rh/conferencia',
    title: 'Marcações que pedem atenção',
    text: 'Relógio do computador alterado, marcação repetida ou enviada com muito atraso. Aviso não é prova: fale com a pessoa antes de anular.',
    target: 'suspicious',
  },
  open('/rh/acessos', 'as Pessoas', 'É onde você cadastra quem usa o Meu Ponto Certo. Clique no menu.'),
  {
    path: '/rh/acessos',
    title: 'Cadastre uma pessoa',
    text: 'O cadastro cria a conta e mostra a senha inicial uma única vez. Entregue só a essa pessoa: no primeiro acesso ela cria a própria senha.',
    target: 'staff-new',
    otherwise: 'staff',
  },
  {
    path: '/rh/acessos',
    title: 'Papéis e equipes',
    text: 'Nesta lista você muda os dados, a jornada, os papéis de cada um e a quem a pessoa responde. Quem não tem gestor é atendido pelo RH.',
    target: 'staff',
  },
  open('/rh/calendario', 'o Calendário', 'Feriados, férias, atestados e folgas. Clique no menu.'),
  {
    path: '/rh/calendario',
    title: 'Dias sem marcação',
    text: 'Um botão cadastra os feriados nacionais do ano. Férias, atestados e folgas entram em "Registrar": nesses dias ninguém é cobrado pela marcação.',
    target: 'calendar',
  },
  open('/rh/empresa', 'a Empresa', 'A última tela só do RH. Clique no menu.'),
  {
    path: '/rh/empresa',
    title: 'Os dados do cartão',
    text: 'Nome, CNPJ e endereço saem em todos os cartões. Aqui também se escolhe o dia em que o período fecha.',
    target: 'company',
  },
];

const TOURS = {
  punching: { employee: EMPLOYEE, team: managed('team', true), hr: managed('hr', true) },
  managing: { employee: [], team: managed('team', false), hr: managed('hr', false) },
} satisfies Record<string, Record<ViewKey, TourStep[]>>;

/** Vazio quando a visão não tem tour: "Meu ponto" para quem não bate ponto. */
export const tourOf = (view: ViewKey, tracksTime: boolean): TourStep[] =>
  TOURS[tracksTime ? 'punching' : 'managing'][view];

/** O próximo passo. Sem ter no que clicar, pula as páginas que só o clique abriria. */
export function nextStep(steps: TourStep[], index: number, clicked: boolean): number {
  let next = index + 1;
  if (!clicked) while (steps[next]?.inner) next++;
  return next;
}

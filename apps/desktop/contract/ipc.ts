import type {
  AbsenceDays,
  AccessRequest,
  AdjustmentList,
  AdjustmentRequest,
  Calendar,
  Cards,
  CompanyDetails,
  CompanyInput,
  DaySummary,
  EventType,
  InitialPassword,
  JourneyState,
  ManagedAdjustments,
  ManagementScope,
  MonthlyReport,
  NewAbsence,
  NewAdjustment,
  NewPerson,
  Overview,
  PendingCount,
  Period,
  PersonCard,
  ProfileInput,
  ReportSignature,
  Role,
  ScheduleInput,
  Setup,
  Staff,
  SuspiciousEntries,
  SyncStatus,
  UserProfile,
  UserStatus,
} from '@meuponto/shared';

/** Contrato entre renderer e processo principal, exposto em window.meuPonto pelo preload. */

export type ErrorCode =
  | 'UNAUTHENTICATED'
  | 'INVALID_CREDENTIALS'
  | 'OFFLINE'
  /** O servidor pede novo login; só afeta o que depende dele. */
  | 'REAUTH'
  /** O papel foi retirado. */
  | 'FORBIDDEN'
  /** Ainda com a senha inicial: precisa criar a própria antes de entrar. */
  | 'PASSWORD_CHANGE'
  | 'INVALID_ACTION'
  | 'VALIDATION'
  | 'REPORT_CHANGED'
  | 'PERIOD_OPEN'
  | 'ALREADY_SIGNED'
  | 'CANCELLED'
  | 'INTERNAL';

export interface AppError {
  code: ErrorCode;
  message: string;
}

/** IPC nunca lança: erros esperados e inesperados voltam como valor, com mensagem em português. */
export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError };

export interface Session {
  user: UserProfile;
  deviceStatus: 'primary' | 'secondary';
  /** Servidor recusou o token: continua marcando ponto, mas precisa entrar de novo para sincronizar. */
  needsReauth: boolean;
  /** Só decide o que aparece: o servidor confere cada chamada. */
  roles: Role[];
  /** false: conta só de gestão. Não há ponto, histórico nem cartão próprios. */
  tracksTime: boolean;
}

export interface SyncState {
  /** Este computador alcança a internet; estar no Wi-Fi não basta. */
  internet: boolean;
  /** Tem internet e o servidor respondeu da última vez. */
  online: boolean;
  running: boolean;
  /** pending + syncing + retry */
  pendingCount: number;
  /** conflict + rejected */
  problemCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
}

/** Cópia de segurança do colaborador neste computador. */
export interface LocalBackup {
  savedAt: string | null;
  recordCount: number;
  /** Quantos, nessa cópia, ainda não tinham sido enviados. */
  unsentCount: number;
  /** A última tentativa falhou (disco cheio, sem permissão). O ponto continua no banco. */
  failed: boolean;
}

export interface SyncItem {
  id: string;
  kind: 'time_entry' | 'adjustment_request' | 'report_signature';
  /** Ex.: "Entrada — 28/12/2026 08:01" */
  description: string;
  status: SyncStatus;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  createdAt: string;
}

export interface PeriodView {
  report: MonthlyReport;
  /** id da marcação/solicitação => estado de sincronização */
  syncStatus: Record<string, SyncStatus>;
}

export interface Dashboard {
  /** Instante UTC de quando foi calculado. */
  now: string;
  timezone: string;
  workDate: string;
  journeyState: JourneyState;
  /** A primeira é a principal; vazio quando encerrada. */
  actions: EventType[];
  today: DaySummary;
  /** Horários previstos (HH:mm); null em dia sem jornada. A saída considera a entrada e o almoço reais. */
  expected: {
    start: string | null;
    breakStart: string | null;
    breakEnd: string | null;
    end: string | null;
  };
  /** Período corrente. */
  period: PeriodView;
  /** Cartões de períodos encerrados que precisam de assinatura, do mais antigo ao mais novo. */
  reportsToSign: ReportListItem[];
  /** Dias anteriores com marcação esquecida, sem solicitação em aberto. */
  daysToFix: string[];
}

/**
 * open: período em curso. awaiting_signature: encerrado, sem assinatura.
 * signed: assinado e o conteúdo continua igual.
 * outdated: assinado, mas algo mudou depois (ajuste aprovado etc.); precisa assinar de novo.
 */
export type ReportStatus = 'open' | 'awaiting_signature' | 'signed' | 'outdated';

export interface ReportListItem {
  period: Period;
  status: ReportStatus;
  signedAt: string | null;
  signatureSyncStatus: SyncStatus | null;
  bankFinalMinutes: number;
}

export interface ReportDetail extends PeriodView {
  status: ReportStatus;
  /** Hash do conteúdo atual; enviar em sign() como prova do que foi visto. */
  hash: string;
  /** Assinatura mais recente (vigente quando status é 'signed'). */
  signature: ReportSignature | null;
  signatureSyncStatus: SyncStatus | null;
  /** Avisos antes de assinar: marcações inconsistentes, ajustes pendentes, itens não sincronizados. */
  warnings: string[];
}

export interface Settings {
  startWithWindows: boolean;
  /** true: fechar a janela mantém o app na bandeja. */
  closeToTray: boolean;
  notificationsEnabled: boolean;
  /** Minutos de antecedência dos lembretes. */
  reminderMinutes: number;
}

export interface MeuPontoApi {
  auth: {
    getSession(): Promise<Result<Session | null>>;
    login(input: { username: string; password: string }): Promise<Result<Session>>;
    /** Cria a senha definitiva a partir da atual e já entra. */
    changePassword(input: {
      username: string;
      password: string;
      newPassword: string;
    }): Promise<Result<Session>>;
    /** Não apaga marcações locais; pendências ficam na fila até o próximo login do mesmo usuário. */
    logout(): Promise<Result<null>>;
  };
  clock: {
    getDashboard(): Promise<Result<Dashboard>>;
    /** Resolve só depois do COMMIT no SQLite; nunca espera a rede. */
    punch(input: { eventType: EventType }): Promise<Result<Dashboard>>;
  };
  history: {
    getPeriod(input: { reference: string }): Promise<Result<PeriodView>>;
    /** Abre "Salvar como"; devolve o caminho. CANCELLED se o usuário desistir. */
    exportCsv(input: { reference: string }): Promise<Result<{ path: string }>>;
  };
  adjustments: {
    create(input: NewAdjustment): Promise<Result<AdjustmentRequest>>;
  };
  reports: {
    /** Do mais recente ao mais antigo, incluindo o período em curso. */
    list(): Promise<Result<ReportListItem[]>>;
    get(input: { reference: string }): Promise<Result<ReportDetail>>;
    /** Exige a senha (conferida localmente, funciona offline). REPORT_CHANGED se o hash não bater. */
    sign(input: {
      reference: string;
      hash: string;
      password: string;
    }): Promise<Result<ReportDetail>>;
    exportPdf(input: { reference: string }): Promise<Result<{ path: string }>>;
  };
  /** Visões de gestor (scope team) e RH (scope hr). Precisam de internet; nada fica guardado aqui. */
  management: {
    pending(): Promise<Result<PendingCount>>;
    overview(input: { scope: ManagementScope }): Promise<Result<Overview>>;
    cards(input: { scope: ManagementScope; reference: string }): Promise<Result<Cards>>;
    /** Sem reference, o período em curso. */
    card(input: {
      scope: ManagementScope;
      userId: string;
      reference?: string;
    }): Promise<Result<PersonCard>>;
    exportCardPdf(input: {
      scope: ManagementScope;
      userId: string;
      reference: string;
    }): Promise<Result<{ path: string }>>;
    /** Resumo de todos no período e, em seguida, o cartão de cada um. */
    exportTeamPdf(input: {
      scope: ManagementScope;
      reference: string;
    }): Promise<Result<{ path: string }>>;
    adjustments(input: {
      scope: ManagementScope;
      list: AdjustmentList;
    }): Promise<Result<ManagedAdjustments>>;
    /** Recusar exige note. */
    decide(input: {
      scope: ManagementScope;
      id: string;
      answer: { decision: 'approved' | 'rejected'; note?: string; excused?: boolean };
    }): Promise<Result<null>>;
    /** Daqui para baixo, só RH. */
    suspicious(input: { reference: string }): Promise<Result<SuspiciousEntries>>;
    voidEntry(input: { id: string; reason: string }): Promise<Result<null>>;
    staff(): Promise<Result<Staff>>;
    setAccess(input: { userId: string; access: AccessRequest }): Promise<Result<null>>;
    /** Cadastros. As senhas iniciais voltam uma vez só e não ficam guardadas em lugar nenhum. */
    getSetup(): Promise<Result<Setup>>;
    getCompany(): Promise<Result<CompanyDetails>>;
    saveCompany(input: CompanyInput): Promise<Result<null>>;
    createPerson(input: NewPerson): Promise<Result<InitialPassword>>;
    updatePerson(input: { userId: string; profile: ProfileInput }): Promise<Result<null>>;
    setSchedule(input: { userId: string; schedule: ScheduleInput }): Promise<Result<null>>;
    /** Gera outra senha inicial e encerra as sessões da pessoa. */
    resetPassword(input: { userId: string }): Promise<Result<InitialPassword>>;
    setStatus(input: { userId: string; status: UserStatus }): Promise<Result<null>>;
    /** Feriados, férias e folgas que caem no ano. */
    getCalendar(input: { year: number }): Promise<Result<Calendar>>;
    addAbsence(input: NewAbsence): Promise<Result<null>>;
    removeAbsence(input: AbsenceDays): Promise<Result<null>>;
    /** Completa os que faltam no ano. */
    addNationalHolidays(input: { year: number }): Promise<Result<null>>;
    /** Ajuste lançado pelo RH, já valendo: no ponto de outra pessoa ou no próprio. */
    adjustDay(input: { userId: string; adjustment: NewAdjustment }): Promise<Result<null>>;
  };
  sync: {
    getState(): Promise<Result<SyncState>>;
    /** Itens não sincronizados. */
    listItems(): Promise<Result<SyncItem[]>>;
    syncNow(): Promise<Result<SyncState>>;
  };
  backup: {
    getState(): Promise<Result<LocalBackup>>;
    openFolder(): Promise<Result<null>>;
  };
  settings: {
    get(): Promise<Result<Settings>>;
    update(input: Partial<Settings>): Promise<Result<Settings>>;
  };
  app: {
    getVersion(): Promise<Result<string>>;
    quit(): Promise<Result<null>>;
    /** Versão nova já baixada, à espera de reiniciar; null se não houver. */
    getUpdate(): Promise<Result<string | null>>;
    /** Fecha, instala e abre de novo. */
    installUpdate(): Promise<Result<null>>;
  };
  /** Cada função devolve o cancelamento da inscrição. */
  events: {
    onSyncState(listener: (state: SyncState) => void): () => void;
    /** Dados locais mudaram (marcação, pull, sessão): recarregar a tela atual. */
    onDataChanged(listener: () => void): () => void;
    /** Navegação pedida pela bandeja/notificação, ex.: "/cartoes/2026-12". */
    onNavigate(listener: (path: string) => void): () => void;
    /** Uma versão nova terminou de baixar. */
    onUpdateReady(listener: (version: string) => void): () => void;
  };
}

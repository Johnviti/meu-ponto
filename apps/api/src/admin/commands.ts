import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import {
  dateSchema,
  EVENT_LABELS,
  formatMinutes,
  periodOf,
  referenceSchema,
  roleSchema,
  timeSchema,
  toLocal,
  usernameSchema,
  userProfileSchema,
  uuidSchema,
  type CardStatus,
} from '@meuponto/shared';
import { z } from 'zod';
import { generatePassword } from '../auth/password.js';
import { SetupError, type AppConfig } from '../config.js';
import type { Database } from '../database/database.js';
import type { UserRow } from '../sync/records.js';
import { formatDate, localToday } from '../sync/report.js';
import {
  addExceptions,
  addSchedule,
  countSignedReports,
  createFirstHr,
  createUser,
  findUser,
  leaveDays,
  loadCompany,
  reportStatus,
  resetPassword,
  reviewAdjustment,
  setAccess,
  setCompany,
  setDeviceStatus,
  setTimeTracking,
  setUserStatus,
  voidEntry,
} from './operations.js';
import type { Output } from './output.js';
import {
  adjustmentDay,
  describeAdjustment,
  describeDay,
  describeSuspicious,
  findAdjustments,
  findEntry,
  suspiciousEntries,
} from './queries.js';
import {
  assertSeedAllowed,
  DEMO_USERNAME,
  DEMO_HR_USERNAME,
  DEMO_MANAGER_USERNAME,
  seedDemo,
} from './seed.js';

export const HELP = `Uso: pnpm --filter @meuponto/api admin <comando> [opções]

Primeira pessoa do RH
  setup:hr             --name --username [--password-file <arquivo novo>]
                       conta de RH e gestão; ela cadastra a empresa e as pessoas pelo aplicativo.
                       Com --password-file, a senha inicial vai só para o arquivo

Empresa e colaboradores
  company:set          [--name] [--document] [--address] [--closing-day 15] [--yes]
                       (0 = último dia do mês; o que for omitido não muda)
  user:create          --name --username --registration [--job-title] [--department]
                       --admission AAAA-MM-DD [--tracking-start AAAA-MM-DD] [--opening-bank=HH:MM]
                       [--no-clock]   só gerencia: não bate ponto nem assina cartão
  user:list
  user:reset-password  --username   gera outra senha inicial
  user:deactivate      --username
  user:activate        --username
  user:set-roles       --username --roles manager,hr|none   gestor e RH, além do próprio ponto
  user:set-clock       --username --clock yes|no [--tracking-start AAAA-MM-DD]
                       se a pessoa bate ponto; "no" só para quem ainda não registrou nada
  user:set-manager     --username --manager <usuário>|none   quem decide os pedidos da pessoa

Jornada, feriados e férias
  schedule:set         --username --from AAAA-MM-DD [--code 01] [--days 1,2,3,4,5] (0 = domingo)
                       [--start 08:00] [--break-start 12:00] [--break-end 13:00] [--end 17:00]
                       [--timezone America/Maceio] [--tolerance 5] [--daily-tolerance 10]
  holiday:add          <AAAA-MM-DD> <descrição>
  leave:add            --username --from --to --label "Férias" [--kind leave|day_off]

Ajustes e cartões
  adjustments:list     [--status pending|approved|rejected|all]
  adjustments:approve  <id> --by "Nome" [--note "..."] [--abonar] [--yes]   mostra os dados e pede confirmação
                       --abonar: numa justificativa, as horas não saem do banco
  adjustments:reject   <id> --by "Nome" [--note "..."]
  entries:void         <id> --by "Nome" --reason "..." [--yes]   anula uma marcação indevida
  report:status        <AAAA-MM>   quem assinou, quem falta, divergências e suspeitas
  entries:suspicious   [AAAA-MM]   relógio, atraso no envio e conflitos (sem mês: todas)

Computadores
  device:list          [--username]
  device:block         <id> [--username]
  device:set-primary   <id> [--username]   também desbloqueia

Desenvolvimento
  seed:demo            dados fictícios, só no banco embutido (sem DATABASE_URL)

O usuário é nome.sobrenome, sem acento. A senha inicial é gerada e mostrada uma vez só; no primeiro
acesso o aplicativo pede que a pessoa crie a dela.
Com PGlite (sem DATABASE_URL), encerre a API antes de usar a CLI.`;

/** Recusa um arquivo que já existe, para não apagar outra senha. */
function createPrivateFile(file: string, content: string): void {
  try {
    writeFileSync(file, content, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    throw new SetupError(
      (error as NodeJS.ErrnoException).code === 'EEXIST'
        ? `O arquivo ${file} já existe. Escolha outro nome.`
        : `Não foi possível criar o arquivo ${file}.`,
    );
  }
}

const text = z.string().trim().min(1);
const minutes = z
  .string()
  .regex(/^-?\d{1,4}:[0-5]\d$/)
  .transform((v) => {
    const [h, m] = v.replace('-', '').split(':').map(Number);
    return (v.startsWith('-') ? -1 : 1) * (h! * 60 + m!);
  });
const integer = z.coerce.number().int().min(0);
const username = usernameSchema;
const PASSWORD_HINT =
  'Anote e entregue só a essa pessoa: não aparece de novo. No primeiro acesso ela cria a própria senha.';
const timezone = text.refine((v) => {
  try {
    return !!toLocal(new Date(), v);
  } catch {
    return false;
  }
});

export interface Context {
  db: Database;
  config: AppConfig;
  out: Output;
  confirm: (question: string) => Promise<boolean>;
}
interface Command {
  /** Recusa antes de abrir o banco, para nem as migrations rodarem. */
  check?: (config: AppConfig) => void;
  run: (context: Context, args: string[]) => Promise<void>;
}

const BOOLEAN_OPTIONS = new Set(['yes', 'noClock', 'abonar']);

/** Opções validadas antes de abrir qualquer transação; chaves em camelCase viram --kebab-case. */
function command<O extends z.ZodRawShape, P extends z.ZodRawShape>(
  positionals: P,
  options: O,
  run: (
    context: Context,
    input: z.output<z.ZodObject<O>> & z.output<z.ZodObject<P>>,
  ) => Promise<void>,
): Command {
  const flag = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  return {
    async run(context, args) {
      const parsed = parseArgs({
        args,
        allowPositionals: true,
        options: Object.fromEntries(
          Object.keys(options).map((k) => [
            flag(k),
            { type: BOOLEAN_OPTIONS.has(k) ? ('boolean' as const) : ('string' as const) },
          ]),
        ),
      });
      const names = Object.keys(positionals);
      if (parsed.positionals.length > names.length)
        throw new SetupError(
          `Argumento sobrando: ${parsed.positionals[names.length]}. Use aspas em textos com espaço.`,
        );
      const raw = Object.fromEntries([
        ...names.map((name, i) => [name, parsed.positionals[i]]),
        ...Object.keys(options).map((k) => [k, parsed.values[flag(k)]]),
      ]);
      const result = z.object({ ...positionals, ...options }).safeParse(raw);
      if (!result.success) {
        const wrong = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
        throw new SetupError(
          `Faltando ou inválido: ${wrong.map((k) => (k in positionals ? `<${k}>` : `--${flag(k)}`)).join(', ')}. Veja "help".`,
        );
      }
      await run(context, result.data as never);
    },
  };
}

const CARD_STATUS: Record<CardStatus, string> = {
  open: 'em aberto',
  not_applicable: 'não se aplica',
  awaiting_signature: 'falta assinar',
  signed: 'assinado',
  outdated: 'divergente',
};
const ROLES = { manager: 'gestor', hr: 'RH' };
const access = (tracksTime: boolean, roles: (keyof typeof ROLES)[]) =>
  [tracksTime ? 'colaborador' : 'não bate ponto', ...roles.map((r) => ROLES[r])].join(', ');

const review = (decision: 'approved' | 'rejected') =>
  command(
    { id: uuidSchema },
    {
      by: text,
      note: text.optional(),
      yes: z.boolean().default(false),
      abonar: z.boolean().default(false),
    },
    async ({ db, config, out, confirm }, { id, by, note, yes, abonar }) => {
      const [request] = await findAdjustments(db, { id });
      if (!request) throw new SetupError('Solicitação não encontrada.');
      describeAdjustment(request).forEach(out.line);
      out.line(await describeDay(db, adjustmentDay(request)));
      if (request.status !== 'pending') throw new SetupError('Esta solicitação já foi decidida.');
      if (decision === 'approved' && !yes && !(await confirm('Aprovar esta solicitação?')))
        return out.line('Nada foi gravado.');

      const entry = await reviewAdjustment(
        db,
        id,
        decision,
        { by, note: note ?? null, excused: abonar },
        config.now(),
      );
      out.line(decision === 'approved' ? 'Solicitação aprovada.' : 'Solicitação recusada.');
      if (entry)
        out.line(
          `${entry.isVoid ? 'Marcação anulada' : 'Marcação criada'}: ${EVENT_LABELS[entry.eventType]} em ${entry.localDatetime.replace('T', ' ')}.`,
        );
    },
  );

const userStatus = (status: 'active' | 'inactive', done: string) =>
  command({}, { username }, async ({ db, out }, input) => {
    await setUserStatus(db, input.username, status);
    out.line(done);
  });

const deviceStatus = (status: 'primary' | 'blocked', done: string) =>
  command({ id: uuidSchema }, { username: username.optional() }, async ({ db, out }, input) => {
    const device = await setDeviceStatus(db, input.id.toLowerCase(), status, input.username);
    out.line(`${device.name} (${device.username}): ${done}.`);
  });

export const commands: Record<string, Command> = {
  'setup:hr': command(
    {},
    { name: text, username, passwordFile: text.optional() },
    async ({ db, config, out }, { name, username, passwordFile }) => {
      const password = generatePassword();
      const file = passwordFile && resolve(passwordFile);
      const content = `Usuário: ${username}\nSenha inicial: ${password}\n`;
      // Antes da conta: se não der para gravar, não fica uma conta com a senha perdida.
      if (file) createPrivateFile(file, content);
      try {
        await createFirstHr(db, { name, username }, password, localToday(config.now(), []));
      } catch (error) {
        if (file) rmSync(file);
        throw error;
      }
      out.line(`Conta criada: ${name}, gestão e RH.`);
      if (file) out.line(`Usuário e senha inicial gravados em ${file}. Apague depois de entregar.`);
      else {
        content.trim().split('\n').forEach(out.line);
        out.line(PASSWORD_HINT);
      }
      out.line('A empresa, as pessoas e as jornadas são cadastradas por ela no aplicativo, em RH.');
    },
  ),
  'company:set': command(
    {},
    {
      name: text.optional(),
      document: text.optional(),
      address: text.optional(),
      closingDay: integer.max(28).optional(),
      yes: z.boolean().default(false),
    },
    async ({ db, out, confirm }, { yes, ...input }) => {
      const current = await loadCompany(db);
      const company = {
        name: input.name ?? current.name,
        document: input.document ?? current.document,
        address: input.address ?? current.address,
        closingDay: input.closingDay ?? current.closingDay,
      };
      const show = (c: typeof company) =>
        `${c.name}, CNPJ ${c.document || '(vazio)'}, ${c.address || '(sem endereço)'}, fechamento no ${c.closingDay ? `dia ${c.closingDay}` : 'último dia do mês'}`;
      if (isDeepStrictEqual(company, current)) return out.line(`Nada a mudar: ${show(current)}.`);
      out.line(`De:   ${show(current)}`);
      out.line(`Para: ${show(company)}`);

      // O endereço não faz parte do texto assinado.
      const signed = isDeepStrictEqual({ ...company, address: current.address }, current)
        ? 0
        : await countSignedReports(db);
      if (signed) {
        out.line(
          `Atenção: ${signed} cartão(ões) já assinado(s) deixarão de conferir e pedirão nova assinatura.`,
        );
        if (!yes && !(await confirm('Mudar mesmo assim?'))) return out.line('Nada foi gravado.');
      }
      await setCompany(db, company);
      out.line('Empresa atualizada.');
    },
  ),
  'user:create': command(
    {},
    {
      name: text,
      username,
      registration: text,
      jobTitle: z.string().default(''),
      department: z.string().default(''),
      admission: dateSchema,
      trackingStart: dateSchema.optional(),
      openingBank: minutes.default(0),
      noClock: z.boolean().default(false),
    },
    async ({ db, config, out }, { admission, trackingStart, openingBank, noClock, ...profile }) => {
      const user = userProfileSchema.parse({
        ...profile,
        id: randomUUID(),
        admissionDate: admission,
        // Sem data informada, começa hoje: contar desde a admissão criaria faltas retroativas.
        trackingStartDate: trackingStart ?? localToday(config.now(), []),
        openingBankMinutes: openingBank,
      });
      const password = generatePassword();
      await createUser(db, user, password, { tracksTime: !noClock });
      out.line(
        noClock
          ? `Conta criada: ${user.name}, sem bater ponto. Falta definir o papel com user:set-roles.`
          : `Conta criada: ${user.name}. Cálculo a partir de ${formatDate(user.trackingStartDate)}. Falta definir a jornada com schedule:set.`,
      );
      out.line(`Usuário: ${user.username}`);
      out.line(`Senha inicial: ${password}`);
      out.line(PASSWORD_HINT);
    },
  ),
  'user:list': command({}, {}, async ({ db, out }) => {
    const users = await db.query<
      UserRow & { schedule: string | null; manager: string | null; roles: (keyof typeof ROLES)[] }
    >(
      `select u.*, (select name from users m where m.id = u.manager_id) as manager,
         array(select role from user_roles r where r.user_id = u.id order by role desc) as roles, (select expected_start || '-' || expected_end from work_schedules s where s.user_id = u.id
         and s.effective_from <= current_date order by effective_from desc, version desc limit 1) as schedule
       from users u order by name`,
    );
    out.table(
      users.map((u) => ({
        nome: u.name,
        usuário: u.username,
        matrícula: u.registration,
        situação: u.status === 'active' ? 'ativo' : 'inativo',
        papéis: access(u.tracks_time, u.roles),
        gestor: u.manager ?? '-',
        jornada: u.schedule ?? (u.tracks_time ? 'não definida' : '-'),
        início: u.tracks_time ? formatDate(u.tracking_start_date) : '-',
        'saldo inicial': u.tracks_time ? formatMinutes(u.opening_bank_minutes) : '-',
      })),
    );
  }),
  'user:reset-password': command({}, { username }, async ({ db, out }, input) => {
    const password = generatePassword();
    await resetPassword(db, input.username, password);
    out.line(`Senha inicial: ${password}`);
    out.line(PASSWORD_HINT);
    out.line('As sessões abertas dessa pessoa foram encerradas.');
  }),
  'user:deactivate': userStatus('inactive', 'Colaborador desativado e sessões encerradas.'),
  'user:activate': userStatus('active', 'Colaborador ativado.'),
  'user:set-roles': command(
    {},
    {
      username,
      roles: z
        .string()
        .transform((v) => (v === 'none' ? [] : v.split(',')))
        .pipe(z.array(roleSchema)),
    },
    async ({ db, out }, input) => {
      const user = await findUser(db, input.username);
      await setAccess(db, user.id, { roles: input.roles }, { by: 'cli' });
      out.line(
        `${user.name}: ${access(user.tracks_time, input.roles)}. O aplicativo mostra a mudança na próxima sincronização.`,
      );
    },
  ),
  'user:set-clock': command(
    {},
    { username, clock: z.enum(['yes', 'no']), trackingStart: dateSchema.optional() },
    async ({ db, config, out }, input) => {
      const start =
        input.clock === 'yes' ? (input.trackingStart ?? localToday(config.now(), [])) : null;
      const user = await setTimeTracking(db, input.username, start);
      out.line(
        start
          ? `${user.name} bate ponto a partir de ${formatDate(start)}. Confira a jornada com schedule:set.`
          : `${user.name} não bate mais ponto.`,
      );
    },
  ),
  'user:set-manager': command(
    {},
    { username, manager: z.union([z.literal('none'), username]) },
    async ({ db, out }, input) => {
      const user = await findUser(db, input.username);
      const manager = input.manager === 'none' ? null : await findUser(db, input.manager);
      await setAccess(db, user.id, { managerId: manager?.id ?? null }, { by: 'cli' });
      out.line(
        manager
          ? `${user.name} agora responde a ${manager.name}.`
          : `${user.name} ficou sem gestor.`,
      );
    },
  ),
  'schedule:set': command(
    {},
    {
      username,
      from: dateSchema,
      code: text.default('01'),
      days: z
        .string()
        .regex(/^[0-6](,[0-6])*$/)
        .default('1,2,3,4,5')
        .transform((v) => [...new Set(v.split(',').map(Number))].sort()),
      start: timeSchema.default('08:00'),
      breakStart: timeSchema.default('12:00'),
      breakEnd: timeSchema.default('13:00'),
      end: timeSchema.default('17:00'),
      timezone: timezone.default('America/Maceio'),
      tolerance: integer.default(5),
      dailyTolerance: integer.default(10),
    },
    async ({ db, config, out }, input) => {
      const user = await findUser(db, input.username);
      const schedule = await addSchedule(db, user.id, {
        code: input.code,
        workDays: input.days,
        expectedStart: input.start,
        expectedBreakStart: input.breakStart,
        expectedBreakEnd: input.breakEnd,
        expectedEnd: input.end,
        timezone: input.timezone,
        effectiveFrom: input.from,
        tolerancePerPunchMinutes: input.tolerance,
        toleranceDailyMinutes: input.dailyTolerance,
      });
      out.line(
        `Jornada versão ${schedule.version}, vigente desde ${formatDate(schedule.effectiveFrom)}.`,
      );
      if (input.from < localToday(config.now(), [schedule]))
        out.line(
          'Atenção: vigência retroativa. Cartões já assinados que mudarem pedirão nova assinatura.',
        );
    },
  ),
  'holiday:add': command(
    { date: dateSchema, label: text },
    {},
    async ({ db, out }, { date, label }) => {
      await addExceptions(db, null, [{ date, kind: 'holiday', label }]);
      out.line(`Feriado em ${formatDate(date)}: ${label}.`);
    },
  ),
  'leave:add': command(
    {},
    {
      username,
      from: dateSchema,
      to: dateSchema,
      label: text,
      kind: z.enum(['leave', 'day_off']).default('leave'),
    },
    async ({ db, out }, { username, from, to, label, kind }) => {
      const user = await findUser(db, username);
      const days = leaveDays(from, to, kind, label);
      await addExceptions(db, user.id, days);
      out.line(
        `${label} para ${user.name}: ${formatDate(from)} a ${formatDate(to)} (${days.length} dias).`,
      );
    },
  ),
  'adjustments:list': command(
    {},
    { status: z.enum(['pending', 'approved', 'rejected', 'all']).default('pending') },
    async ({ db, out }, { status }) => {
      const requests = await findAdjustments(db, status === 'all' ? {} : { status });
      if (!requests.length) return out.line('Nenhuma solicitação.');
      for (const request of requests) ['', ...describeAdjustment(request)].forEach(out.line);
    },
  ),
  'adjustments:approve': review('approved'),
  'adjustments:reject': review('rejected'),
  'report:status': command(
    { reference: referenceSchema },
    {},
    async ({ db, config, out }, { reference }) => {
      out.table(
        (await reportStatus(db, reference, config.now())).map((r) => ({
          nome: r.user.name,
          usuário: r.user.username,
          situação: CARD_STATUS[r.status],
          detalhe: r.signedAt && !r.detail ? `em ${r.signedAt}` : r.detail,
          suspeitas: r.suspicious,
        })),
      );
    },
  ),
  'entries:void': command(
    { id: uuidSchema },
    { by: text, reason: text.min(5).max(500), yes: z.boolean().default(false) },
    async ({ db, config, out, confirm }, { id, by, reason, yes }) => {
      const found = await findEntry(db, id);
      if (!found) throw new SetupError('Marcação não encontrada.');
      found.description.forEach(out.line);
      out.line(await describeDay(db, found.entry));
      if (!yes && !(await confirm('Anular esta marcação? Ela continua guardada, sem contar.')))
        return out.line('Nada foi gravado.');
      const { requestedByUser } = await voidEntry(db, id, { by, reason }, config.now());
      out.line(
        requestedByUser
          ? 'Marcação anulada, e o pedido pendente do colaborador foi aprovado.'
          : 'Marcação anulada.',
      );
    },
  ),
  'entries:suspicious': command(
    { reference: referenceSchema.optional() },
    {},
    async ({ db, out }, { reference }) => {
      const [company] = await db.query<{ closing_day: number }>(
        'select closing_day from company_settings',
      );
      const range = reference ? periodOf(reference, company!.closing_day) : undefined;
      const entries = await suspiciousEntries(db, range);
      if (!entries.length) return out.line('Nenhuma marcação suspeita.');
      for (const entry of entries) ['', ...describeSuspicious(entry)].forEach(out.line);
      out.line('');
      out.line(
        `${entries.length} marcação(ões). Aviso não é prova: enviar com atraso é normal para quem ficou sem internet.`,
      );
    },
  ),
  'device:list': command({}, { username: username.optional() }, async ({ db, out }, input) => {
    const labels = { primary: 'principal', secondary: 'secundário', blocked: 'bloqueado' };
    const devices = await db.query<{
      id: string;
      name: string;
      username: string;
      status: keyof typeof labels;
      last_sync_at: string | null;
    }>(
      `select u.username, d.id, d.name, d.status, d.last_sync_at from devices d join users u on u.id = d.user_id
       where $1::text is null or u.username = $1 order by u.username, d.created_at`,
      [input.username ?? null],
    );
    out.table(
      devices.map((d) => ({
        id: d.id,
        computador: d.name,
        usuário: d.username,
        situação: labels[d.status],
        'última sincronização': d.last_sync_at ?? 'nunca',
      })),
    );
  }),
  'device:block': deviceStatus('blocked', 'bloqueado, sessões encerradas'),
  'device:set-primary': deviceStatus('primary', 'definido como principal'),
  'seed:demo': {
    check: assertSeedAllowed,
    ...command({}, {}, async ({ db, config, out }) => {
      const { created } = await seedDemo(db, config);
      out.line(
        `Demonstração pronta: ${created} marcações novas. Entre com ${DEMO_USERNAME}, ${DEMO_MANAGER_USERNAME} ou ${DEMO_HR_USERNAME}; a senha está em docs/api.md.`,
      );
    }),
  },
};

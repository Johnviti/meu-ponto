// Fluxo completo com Electron e API reais (seção 12 da especificação).
// Uso, com tudo compilado: node scripts/e2e.mjs
// Um proxy entre app e API simula queda de internet e resposta perdida.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'meu-ponto-e2e-'));
const shots = process.env.E2E_SHOTS;
const API = 3399;
const PROXY = 3398;
const demo = { username: 'demo', password: 'demo-ponto-2026' };
const env = {
  ...process.env,
  PORT: String(API),
  DATABASE_URL: '',
  NODE_ENV: 'development',
  MEUPONTO_DATA_DIR: join(temp, 'api'),
};
const step = (text) => console.log(`${((Date.now() - began) / 1000).toFixed(1)}s  ${text}`);
const began = Date.now();

let mode = 'on';
let dropped = 0;
let woken = 0;
const proxy = http.createServer((req, res) => {
  if (req.url === '/health') woken++;
  if (mode === 'off') return req.socket.destroy();
  const lose = mode === 'lose-push' && req.url === '/sync/push';
  const upstream = http.request(
    { host: '127.0.0.1', port: API, path: req.url, method: req.method, headers: req.headers },
    (r) => {
      if (!lose) return (res.writeHead(r.statusCode, r.headers), r.pipe(res));
      r.resume().on('end', () => {
        dropped++;
        mode = 'on';
        req.socket.destroy();
      });
    },
  );
  upstream.on('error', () => req.socket.destroy());
  req.pipe(upstream);
});

async function until(what, check, ms = 20_000) {
  const limit = Date.now() + ms;
  for (;;) {
    const value = await check().catch(() => null);
    if (value) return value;
    if (Date.now() > limit) throw new Error(`Tempo esgotado: ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}
const post = (path, body, token) =>
  fetch(`http://127.0.0.1:${API}${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      'content-type': 'application/json',
      ...(token && { authorization: `Bearer ${token}` }),
    },
  }).then((r) => r.json());

/** Lê o banco central como outro dispositivo. */
let central;
const otherDevice = randomUUID();
async function pullAll() {
  central ??= await post('/auth/login', {
    ...demo,
    device: { id: otherDevice, name: 'e2e', platform: 'test', appVersion: '0' },
  });
  const out = { entries: [], signatures: [] };
  for (let cursor = '', more = true; more;) {
    const page = await fetch(
      `http://127.0.0.1:${API}/sync/pull?cursor=${encodeURIComponent(cursor)}`,
      {
        headers: { authorization: `Bearer ${central.accessToken}` },
      },
    ).then((r) => r.json());
    out.entries.push(...page.entries);
    out.signatures.push(...page.signatures);
    cursor = page.cursor;
    more = page.hasMore;
  }
  return out;
}

let api, app, page;
const startApi = async () => {
  api = spawn(process.execPath, ['dist/main.js'], {
    cwd: join(root, 'apps/api'),
    env,
    stdio: 'ignore',
  });
  await until('API no ar', () => fetch(`http://127.0.0.1:${API}/health`).then((r) => r.ok));
};
const stopApi = () =>
  new Promise((r) => {
    api.once('exit', r);
    api.kill();
  });
const admin = (...args) => {
  const run = spawnSync(process.execPath, ['dist/admin/cli.js', ...args], {
    cwd: join(root, 'apps/api'),
    env,
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  return run.stdout;
};
const launch = async () => {
  app = await _electron.launch({
    args: [join(root, 'apps/desktop')],
    env: {
      ...process.env,
      MEUPONTO_USER_DATA: join(temp, 'user'),
      MEUPONTO_API_URL: `http://127.0.0.1:${PROXY}`,
    },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => {
    throw e;
  });
};
const call = (path, input) =>
  page.evaluate(
    async ([p, i]) => {
      const [area, fn] = p.split('.');
      const r = await window.meuPonto[area][fn](i);
      if (!r.ok) throw new Error(`${p}: ${r.error.code} ${r.error.message}`);
      return r.data;
    },
    [path, input],
  );
const signIn = async (username) => {
  await page.getByLabel('Usuário').fill(username);
  await page.getByLabel('Senha', { exact: true }).fill(demo.password);
  await page.getByRole('button', { name: /entrar/i }).click();
  await until(
    `sessão de ${username}`,
    async () => (await call('auth.getSession'))?.user.username === username,
  );
};
const switchTo = async (username) => {
  await call('auth.logout');
  await page.reload();
  await signIn(username);
};
/** Percorre o tour inteiro só com o Enter e devolve os títulos dos passos. */
const walkTour = async (first) => {
  const tour = page.locator('dialog', { has: page.getByRole('progressbar', { name: /tour/i }) });
  // O cartão fica ocupado enquanto a tela do passo carrega.
  const title = tour.locator('[aria-busy="false"] h2');
  await title.filter({ hasText: first }).waitFor();
  const seen = [];
  while (await tour.count()) {
    const current = await title.textContent();
    assert.notEqual(current, seen.at(-1), `tour parado em ${current}`);
    seen.push(current);
    await page.keyboard.press('Enter');
    await until(
      'próximo passo do tour',
      async () =>
        !(await tour.count()) || ((await title.count()) && (await title.textContent()) !== current),
    );
  }
  return seen;
};
const button = (name) => page.getByRole('button', { name, exact: true });
const shot = (name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });

try {
  admin('seed:demo');
  // Uma gestora que não bate ponto, criada como na implantação.
  const created = admin(
    'user:create',
    ...['--name', 'Isadora Exemplo Lima', '--username', 'isadora.lima', '--no-clock'],
    ...['--registration', '000150', '--admission', '2026-01-05'],
  );
  const initial = /Senha inicial: (\S+)/.exec(created)[1];
  admin('user:set-roles', '--username', 'isadora.lima', '--roles', 'manager');
  admin('user:set-manager', '--username', 'livia', '--manager', 'isadora.lima');
  await startApi();
  await new Promise((r) => proxy.listen(PROXY, '127.0.0.1', r));
  step('API no ar e semeada');

  await launch();
  await until('servidor acordado antes do login', async () => woken > 0);
  assert.equal(
    await page.getByText(/servidor/i).count(),
    0,
    'o endereço não é assunto de quem usa',
  );
  await assert.rejects(call('settings.update', { apiUrl: 'https://outro.exemplo.com' }));
  await signIn(demo.username);
  await page.getByRole('heading', { name: 'Boas-vindas ao Meu Ponto Certo' }).waitFor();
  assert.ok(
    await page.evaluate(() => [...document.images].every((i) => i.complete && i.naturalWidth)),
  );
  await shot('real-boas-vindas');
  const steps = await walkTour('Boas-vindas ao Meu Ponto Certo');
  assert.ok(steps.includes('Confira e assine') && steps.at(-1) === 'Pronto, você conhece tudo');
  assert.equal((await call('clock.getDashboard')).today.entries.length, 0);
  step(`tour do primeiro acesso: ${steps.length} passos, nenhuma marcação criada`);
  await page.getByRole('link', { name: 'Início' }).click();
  await button('Iniciar expediente').waitFor({ timeout: 20_000 });
  await shot('real-inicio');
  step('login e jornada carregada');

  await button('Iniciar expediente').click();
  await until('entrada sincronizada', async () => (await call('sync.getState')).pendingCount === 0);
  step('entrada registrada e sincronizada');

  mode = 'off';
  for (const name of ['Iniciar almoço', 'Retornar do almoço']) {
    await page.waitForTimeout(1100);
    await button(name).click();
  }
  await page.waitForTimeout(1100);
  await button('Encerrar expediente').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Encerrar expediente' }).click();
  await until(
    'jornada encerrada',
    async () => (await call('clock.getDashboard')).journeyState === 'closed',
  );
  assert.equal((await call('sync.getState')).pendingCount, 3);
  const warning = page.getByRole('alert').filter({ hasText: /3 registros estão só neste/ });
  await warning.getByRole('button', { name: 'Tentar agora' }).waitFor();
  await shot('real-offline');
  const copy = await call('backup.getState');
  assert.deepEqual([copy.unsentCount, copy.failed], [3, false]);
  step('almoço, retorno e saída registrados offline: 3 pendentes, aviso na tela e cópia pessoal');

  await app.close();
  await launch();
  await until(
    'painel reaberto',
    async () => (await call('clock.getDashboard')).today.entries.length === 4,
  );
  assert.equal((await call('sync.getState')).pendingCount, 3);
  step('reaberto offline: 4 marcações preservadas');

  const [first] = (await call('clock.getDashboard')).reportsToSign;
  const reference = first.period.reference;
  await page.evaluate((r) => {
    location.hash = `#/cartoes/${r}`;
  }, reference);
  await page.getByRole('checkbox').check();
  await page.getByLabel('Sua senha').fill('senha-errada');
  await button('Assinar cartão').click();
  await page
    .getByText(/senha.*(incorreta|não confere|inválida)/i)
    .first()
    .waitFor();
  assert.equal((await call('reports.get', { reference })).signature, null);
  await page.getByLabel('Sua senha').fill(demo.password);
  if (!(await page.getByRole('checkbox').isChecked())) await page.getByRole('checkbox').check();
  await button('Assinar cartão').click();
  const signed = await until('cartão assinado', async () => {
    const d = await call('reports.get', { reference });
    return d.status === 'signed' && d;
  });
  await shot('real-assinado');
  step(`cartão ${reference} assinado offline (senha errada recusada)`);

  const pdf = join(temp, 'cartao.pdf');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, pdf);
  await call('reports.exportPdf', { reference });
  assert.ok(existsSync(pdf) && statSync(pdf).size > 10_000);
  const csv = join(temp, 'historico.csv');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, csv);
  await call('history.exportCsv', { reference });
  assert.ok(statSync(csv).size > 500);
  step('PDF e CSV salvos');

  mode = 'lose-push';
  await until('resposta perdida', async () => {
    await call('sync.syncNow').catch(() => {});
    return dropped === 1;
  });
  assert.ok(
    (await call('sync.getState')).pendingCount > 0,
    'sem confirmação, os itens continuam na fila',
  );
  await until(
    'tudo sincronizado',
    async () => {
      const s = await call('sync.syncNow');
      return s.pendingCount === 0;
    },
    40_000,
  );
  assert.equal((await call('sync.getState')).problemCount, 0);
  step('internet voltou, resposta do servidor perdida uma vez, reenvio concluído');

  const { entries, signatures } = await pullAll();
  const { workDate } = await call('clock.getDashboard');
  const today = entries.filter((e) => e.entry.workDate === workDate);
  assert.deepEqual(today.map((e) => e.entry.eventType).sort(), [
    'break_end',
    'break_start',
    'clock_in',
    'clock_out',
  ]);
  assert.ok(today.every((e) => e.conflictReason === null));
  const mine = signatures.filter((s) => s.signature.reference === reference);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].signature.id, signed.signature.id);
  assert.equal(mine[0].conflictReason, null, 'o servidor chegou ao mesmo hash');
  step('banco central: 4 marcações sem duplicidade e assinatura conferida');

  // Outro computador registra uma segunda entrada; o colaborador pede e o RH aprova a anulação.
  const original = today.find((e) => e.entry.eventType === 'clock_in').entry;
  const before = new Date(Date.parse(original.occurredAtUtc) - 60_000).toISOString();
  const duplicate = {
    ...original,
    id: randomUUID(),
    deviceId: otherDevice,
    occurredAtUtc: before,
    localDatetime: new Date(Date.parse(before) + original.utcOffset * 60_000)
      .toISOString()
      .slice(0, 19),
  };
  const pushed = await post(
    '/sync/push',
    { operations: [{ kind: 'time_entry', payload: duplicate }] },
    central.accessToken,
  );
  assert.equal(pushed.results[0].status, 'conflict');
  await call('sync.syncNow');
  const day = async () => (await call('clock.getDashboard')).today;
  assert.equal((await day()).status, 'inconsistent');
  await shot('real-duplicada');
  const request = await call('adjustments.create', {
    kind: 'removal',
    timeEntryId: duplicate.id,
    reason: 'Entrada repetida em outro computador',
  });
  await until('pedido enviado', async () => (await call('sync.syncNow')).pendingCount === 0);
  await stopApi();
  assert.match(admin('adjustments:list'), /repetida em outro computador/);
  admin('adjustments:approve', request.id, '--by', 'RH Teste', '--yes');
  assert.match(admin('report:status', reference), /assinado/i);
  await startApi();
  await until('anulação recebida', async () => {
    await call('sync.syncNow');
    return (await day()).status === 'complete';
  });
  const fixed = await day();
  assert.equal(fixed.effectiveEntryIds.length, 4);
  assert.ok(
    fixed.entries.some((e) => e.id === duplicate.id),
    'a duplicada continua guardada',
  );
  assert.equal((await call('reports.get', { reference })).status, 'signed');
  const { syncStatus } = await call('history.getPeriod', {
    reference: (await call('clock.getDashboard')).period.report.period.reference,
  });
  assert.equal(syncStatus[duplicate.id], 'synced', 'conflito resolvido não fica como pendente');
  assert.equal((await call('sync.getState')).problemCount, 0);
  step(
    'entrada duplicada anulada pelo RH: dia normalizado, original preservada, assinatura intacta',
  );

  // Gestor e RH, no mesmo computador e pelas telas.
  const reason = 'Reunião externa sem acesso ao computador';
  await call('adjustments.create', { kind: 'justification', workDate, reason });
  await until('justificativa enviada', async () => {
    return (await call('sync.syncNow')).pendingCount === 0;
  });
  assert.deepEqual((await call('auth.getSession')).roles, []);
  await assert.rejects(call('management.overview', { scope: 'team' }), /FORBIDDEN/);

  await switchTo('gestor');
  await page.getByRole('link', { name: /Minha equipe/ }).click();
  assert.ok((await walkTour('Esta é a sua equipe')).includes('O cartão de cada pessoa'));
  await page.getByRole('link', { name: 'Equipe', exact: true }).click();
  await page.getByRole('row', { name: /Marina/ }).waitFor();
  await shot('real-equipe');
  await page.getByRole('link', { name: /^Solicitações/ }).click();
  const card = page.getByRole('listitem').filter({ hasText: reason });
  await card.getByRole('button', { name: /^Aprovar/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Aprovar' }).click();
  await card.waitFor({ state: 'detached' });
  await shot('real-solicitacoes');
  await page.getByRole('link', { name: 'Cartões', exact: true }).click();
  await page.getByRole('row', { name: /Marina/ }).waitFor();
  await page.evaluate((r) => {
    location.hash = `#/equipe/cartoes?ref=${r}`;
  }, reference);
  await page.getByRole('row', { name: /Marina.*Assinado/ }).waitFor();
  const team = await call('management.cards', { scope: 'team', reference });
  const marina = team.people.find((p) => p.name.startsWith('Marina'));
  const managed = join(temp, 'cartao-equipe.pdf');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, managed);
  await call('management.exportCardPdf', { scope: 'team', userId: marina.id, reference });
  assert.ok(statSync(managed).size > 10_000);
  await assert.rejects(call('management.staff'), /FORBIDDEN/);
  step('gestor aprovou o pedido da equipe e salvou o PDF; área do RH recusada');

  await switchTo('rh');
  await page.getByRole('link', { name: /^RH/ }).click();
  assert.ok((await walkTour('Esta é a visão do RH')).includes('Papéis e equipes'));
  await page.getByRole('link', { name: 'Pessoas' }).click();
  await page.getByRole('button', { name: /Editar Marina/ }).click();
  await page.getByRole('tab', { name: 'Acesso' }).click();
  await page.getByLabel('Responde a').selectOption('');
  await page.getByRole('dialog').getByRole('button', { name: 'Salvar' }).click();
  await page.getByRole('row', { name: /Marina.*Sem gestor/ }).waitFor();
  await shot('real-acessos');
  step('RH tirou a colaboradora da equipe');

  // Primeiro acesso: a senha inicial não entra, só cria a definitiva.
  await call('auth.logout');
  await page.reload();
  await page.getByLabel('Usuário').fill('Isadora.Lima');
  await page.getByLabel('Senha', { exact: true }).fill(initial);
  await page.getByRole('button', { name: /entrar/i }).click();
  await page.getByRole('heading', { name: 'Crie a sua senha' }).waitFor();
  assert.equal(await call('auth.getSession'), null);
  await shot('real-nova-senha');
  await page.getByLabel('Nova senha', { exact: true }).fill(demo.password);
  await page.getByLabel('Repita a nova senha').fill(demo.password);
  await page.keyboard.press('Enter');
  const own = await walkTour('Esta é a sua equipe');
  assert.ok(!own.includes('Marque o ponto aqui'));
  await page.evaluate(() => (location.hash = '#/'));
  await page.getByRole('row', { name: /Lívia/ }).waitFor();
  assert.equal(await page.getByRole('link', { name: /Meu ponto|Histórico/ }).count(), 0);
  await assert.rejects(call('clock.punch', { eventType: 'clock_in' }), /não bate ponto/);
  await shot('real-gestora-sem-ponto');
  const report = join(temp, 'relatorio-equipe.pdf');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, report);
  await page.evaluate((r) => {
    location.hash = `#/equipe/cartoes?ref=${r}`;
  }, reference);
  await page.getByRole('button', { name: 'Relatório em PDF' }).click();
  await until('relatório salvo', async () => statSync(report).size > 10_000);
  if (shots) copyFileSync(report, join(shots, 'relatorio-equipe.pdf'));
  await switchTo('isadora.lima');
  step('gestora sem ponto criou a senha no primeiro acesso, viu a equipe e salvou o relatório');

  await switchTo('gestor');
  await assert.rejects(
    call('management.card', { scope: 'team', userId: marina.id, reference }),
    /VALIDATION/,
  );
  await switchTo(demo.username);
  const answered = (await day()).adjustments.find((a) => a.reason === reason);
  assert.equal(answered.status, 'approved');
  assert.match(answered.reviewedBy, /Renato/);
  step('gestor deixou de ver a pessoa; ela recebeu a decisão com o nome de quem aprovou');

  for (const [name, hash] of [
    ['real-historico', '#/historico'],
    ['real-cartoes', '#/cartoes'],
  ]) {
    await page.evaluate((h) => {
      location.hash = h;
    }, hash);
    await page.waitForTimeout(500);
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight),
      `rolagem dupla em ${hash}`,
    );
    await shot(name);
  }
  // O pior caso: sem internet, e o banco local e as cópias dele somem.
  mode = 'off';
  const lost = 'Registro feito antes de perder o banco local';
  await call('adjustments.create', { kind: 'justification', workDate, reason: lost });
  await app.close();
  const data = join(temp, 'user', 'data');
  for (const suffix of ['', '-wal', '-shm'])
    rmSync(join(data, `meu-ponto.db${suffix}`), { force: true });
  for (const name of readdirSync(join(data, 'backups')))
    if (name.endsWith('.db')) rmSync(join(data, 'backups', name));
  const people = readdirSync(join(data, 'backups', 'pessoas'));
  assert.equal(people.length, 4, 'uma pasta para cada pessoa que usou o computador');
  for (const person of people)
    for (const name of readdirSync(join(data, 'backups', 'pessoas', person)))
      assert.doesNotMatch(
        readFileSync(join(data, 'backups', 'pessoas', person, name), 'utf8'),
        /refreshToken|accessToken|verifier/i,
      );
  mode = 'on';
  await launch();
  await signIn(demo.username);
  await until(
    'pedido recuperado e enviado',
    async () => (await call('sync.syncNow')).pendingCount === 0,
  );
  assert.equal((await call('sync.getState')).problemCount, 0);
  assert.ok((await day()).adjustments.some((a) => a.reason === lost));
  await switchTo('rh');
  const inbox = await call('management.adjustments', { scope: 'hr', list: 'pending' });
  assert.ok(JSON.stringify(inbox).includes(lost), 'o servidor recebeu o que só existia na cópia');
  step('banco local perdido: a cópia pessoal devolveu o pedido e ele chegou ao servidor');
  console.log('E2E OK');
} catch (error) {
  await shot('falha')?.catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  proxy.close();
  proxy.closeAllConnections();
  if (api && api.exitCode === null && api.signalCode === null) await stopApi();
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

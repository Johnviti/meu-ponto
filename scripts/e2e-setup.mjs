// Implantação do zero com Electron e API reais: a primeira pessoa do RH cadastra tudo pelo aplicativo.
// Uso, com tudo compilado: node scripts/e2e-setup.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'meu-ponto-e2e-setup-'));
const shots = process.env.E2E_SHOTS;
const PORT = 3397;
const url = `http://127.0.0.1:${PORT}`;
const password = 'senha-criada-2026';
const env = {
  ...process.env,
  PORT: String(PORT),
  DATABASE_URL: '',
  NODE_ENV: 'development',
  MEUPONTO_DATA_DIR: join(temp, 'api'),
};
const began = Date.now();
const step = (text) => console.log(`${((Date.now() - began) / 1000).toFixed(1)}s  ${text}`);

async function until(what, check, ms = 20_000) {
  const limit = Date.now() + ms;
  for (;;) {
    const value = await check().catch(() => null);
    if (value) return value;
    if (Date.now() > limit) throw new Error(`Tempo esgotado: ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}
const admin = (...args) =>
  spawnSync(process.execPath, ['dist/admin/cli.js', ...args], {
    cwd: join(root, 'apps/api'),
    env,
    encoding: 'utf8',
  });

let api, app, page;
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
const button = (name) => page.getByRole('button', { name, exact: true });
const field = (name) => page.getByLabel(name, { exact: true });
const dialog = () => page.getByRole('dialog');
const shot = (name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });

/** Entra com a senha inicial e cria a definitiva, como no primeiro acesso de qualquer pessoa. */
const firstAccess = async (username, initial) => {
  await field('Usuário').fill(username);
  await field('Senha').fill(initial);
  const type = (name) => field(name).getAttribute('type');
  assert.equal(await type('Senha'), 'password');
  await button('Mostrar senha').click();
  assert.equal(await type('Senha'), 'text');
  await button('Ocultar senha').click();
  assert.equal(await type('Senha'), 'password');
  await page.getByRole('button', { name: /entrar/i }).click();
  await page.getByRole('heading', { name: 'Crie a sua senha' }).waitFor();
  await field('Nova senha').fill(password);
  await field('Repita a nova senha').fill(password);
  // Cada campo tem o seu olho.
  await button('Mostrar senha').last().click();
  assert.deepEqual(
    [await type('Nova senha'), await type('Repita a nova senha')],
    ['password', 'text'],
  );
  await shot('senha-confirmacao');
  await page.keyboard.press('Enter');
  await until(
    `sessão de ${username}`,
    async () => (await call('auth.getSession'))?.user.username === username,
  );
};
const signOut = async () => {
  await call('auth.logout');
  await page.reload();
  await field('Usuário').waitFor();
};
/** Lê a senha inicial na tela, a única vez em que ela aparece. */
const readIssued = async () => {
  await dialog().getByText('Anote agora').waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const [username, initial] = await dialog().locator('dd').allTextContents();
  await button('Já anotei').click();
  await dialog().waitFor({ state: 'detached' });
  return { username, initial };
};

try {
  const file = join(temp, 'acesso-inicial.txt');
  const setup = ['setup:hr', '--name', 'Helena Exemplo Prado', '--username', 'helena.prado'];
  const created = admin(...setup, '--password-file', file);
  assert.equal(created.status, 0, created.stderr + created.stdout);
  const initial = /Senha inicial: (\S+)/.exec(readFileSync(file, 'utf8'))[1];
  assert.ok(!(created.stdout + created.stderr).includes(initial), 'a senha só vai para o arquivo');
  assert.notEqual(admin(...setup).status, 0, 'só existe uma primeira pessoa do RH');
  step('conta da primeira pessoa do RH criada, senha só no arquivo');

  api = spawn(process.execPath, ['dist/main.js'], {
    cwd: join(root, 'apps/api'),
    env,
    stdio: 'ignore',
  });
  await until('API no ar', () => fetch(`${url}/health`).then((r) => r.ok));
  app = await _electron.launch({
    args: [join(root, 'apps/desktop')],
    env: { ...process.env, MEUPONTO_USER_DATA: join(temp, 'user'), MEUPONTO_API_URL: url },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => {
    throw e;
  });

  await firstAccess('helena.prado', initial);
  await page.getByRole('heading', { name: 'Vamos deixar tudo pronto' }).waitFor();
  await page.waitForTimeout(500);
  assert.equal(await dialog().count(), 0, 'o tour não disputa com o guia');
  await shot('implantacao-guia');
  step('primeiro acesso leva ao guia');

  await page.getByRole('link', { name: 'Preencher a empresa' }).click();
  await field('Nome da empresa').fill('Empresa Exemplo Ltda.');
  await field('CNPJ').fill('11222333000180');
  await field('Endereço').fill('Rua do Exemplo, 100, Maceió/AL');
  await button('Salvar').click();
  await page.getByText('Este CNPJ não confere').waitFor();
  await field('CNPJ').fill('11222333000181');
  await shot('implantacao-empresa');
  await button('Salvar').click();
  step('empresa cadastrada (CNPJ errado recusado)');

  await page.getByRole('link', { name: 'Completar o meu cadastro' }).click();
  await field('Matrícula').fill('000101');
  await field('Admissão').fill('05012026');
  await field('Cargo (opcional)').fill('Gerente');
  await button('Salvar').click();
  await field('Entrada').waitFor();
  await field('Entrada').fill('09:00');
  await field('Saída').fill('18:00');
  await shot('implantacao-jornada');
  await button('Salvar').click();
  await dialog().waitFor({ state: 'detached' });
  const own = page.getByRole('row', { name: /Helena/ });
  await own.getByText('09:00 às 18:00').waitFor();
  assert.equal((await call('management.getSetup')).ownSchedule, true);
  step('próprio cadastro e jornada');

  await page.getByRole('link', { name: 'Visão geral' }).click();
  await page.getByRole('link', { name: 'Cadastrar os feriados' }).click();
  await page.getByRole('button', { name: /^Feriados nacionais/ }).click();
  await dialog().getByText('Sexta-feira Santa').waitFor();
  await shot('implantacao-feriados');
  await button('Cadastrar').click();
  await page.getByRole('link', { name: 'Cadastrar uma pessoa' }).waitFor();
  await page.getByRole('link', { name: 'Pessoas', exact: true }).click();
  step('feriados nacionais do ano, e o guia segue para a equipe');

  // Uma gestora do RH que não bate ponto, e quem bate ponto e responde à primeira.
  await button('Cadastrar pessoa').click();
  await field('Nome completo').fill('Íris Modelo da Paz');
  assert.equal(await field('Usuário').inputValue(), 'iris.paz');
  await field('Matrícula').fill('000100');
  await field('Admissão').fill('05/01/2026');
  await page.getByRole('switch', { name: /Bate ponto/ }).click();
  await page.getByRole('switch', { name: /Gestor/ }).click();
  await page.getByRole('switch', { name: /RH/ }).click();
  await button('Cadastrar').click();
  const owner = await readIssued();

  await button('Cadastrar pessoa').click();
  await field('Nome completo').fill('Otávio Teste Nunes');
  await field('Matrícula').fill('000101');
  await field('Admissão').fill('05/01/2026');
  await field('Responde a').selectOption({ label: 'Helena Exemplo Prado' });
  await button('Cadastrar').click();
  await dialog().getByText('já é de Helena').waitFor();
  await field('Matrícula').fill('000102');
  await shot('implantacao-pessoa');
  await button('Cadastrar').click();
  await dialog().getByText('Anote agora').waitFor();
  const employee = await readIssued();
  await page.getByRole('row', { name: /Otávio.*Helena/ }).waitFor();
  await shot('implantacao-pessoas');
  step('duas pessoas cadastradas (matrícula repetida recusada)');

  // Férias que começam hoje: quem está de férias não é cobrado pela marcação.
  const { workDate } = await call('clock.getDashboard');
  const br = (date) => date.split('-').reverse().join('');
  const until30 = new Date(Date.parse(workDate) + 29 * 86_400_000).toISOString().slice(0, 10);
  await page.getByRole('link', { name: 'Calendário' }).click();
  await button('Registrar').click();
  await dialog().getByLabel('Quem').selectOption({ label: 'Otávio Teste Nunes' });
  assert.equal(
    await dialog()
      .getByRole('option', { name: /Helena/ })
      .count(),
    0,
  );
  await field('Primeiro dia').fill(br(workDate));
  await field('Último dia').fill(br(until30));
  await shot('implantacao-ferias');
  await dialog().getByRole('button', { name: 'Registrar' }).click();
  await page.getByRole('listitem').filter({ hasText: 'Otávio' }).getByText('30 dias').waitFor();
  await shot('implantacao-calendario');
  step('férias registradas no calendário');

  await page.getByRole('link', { name: 'Empresa', exact: true }).click();
  await field('CNPJ').waitFor();
  assert.equal(await field('CNPJ').inputValue(), '11.222.333/0001-81');
  await call('sync.syncNow');
  await page.evaluate(() => (location.hash = '#/'));
  await button('Iniciar expediente').waitFor();
  await shot('implantacao-inicio');
  // O tour do ponto, segurado até aqui, pode abrir agora.
  await until('marcação de quem se cadastrou', async () => {
    const d = await call('clock.getDashboard');
    return d.journeyState === 'not_started' && d.period;
  });
  await call('clock.punch', { eventType: 'clock_in' });
  await until('entrada enviada', async () => (await call('sync.syncNow')).pendingCount === 0);
  const { people } = await call('management.staff');
  const helena = people.find((p) => p.self);
  assert.equal(helena.hasRecords, true);
  await assert.rejects(
    call('management.setSchedule', {
      userId: helena.id,
      schedule: { ...helena.schedule, expectedStart: '10:00' },
    }),
    /próprio cadastro/,
  );
  step('ela já bate ponto; depois disso não muda mais a própria jornada');

  // O RH acerta o próprio dia; o de quem nunca entrou no aplicativo ainda não dá.
  await page.evaluate((id) => (location.hash = `#/rh/pessoas/${id}`), helena.id);
  // Com a implantação completa, o tour do RH se apresenta na primeira visita.
  await button('Pular tour').click();
  await button('Ajustar um dia').click();
  await dialog().getByRole('button', { name: 'Corrigir marcação' }).click();
  await field('Horário correto').fill('00:00');
  await field('Motivo').fill('Computador demorou a ligar');
  await shot('rh-ajuste');
  await button('Salvar ajuste').click();
  await dialog().getByText('Ajuste salvo').waitFor();
  await shot('rh-ajuste-salvo');
  await dialog().getByRole('button', { name: 'Fechar' }).last().click();
  await until('ajuste no próprio computador', async () => {
    const { today } = await call('clock.getDashboard');
    const valid = today.entries.find((e) => today.effectiveEntryIds.includes(e.id));
    return today.entries.length === 2 && valid.localDatetime.endsWith('T00:00:00');
  });
  await shot('rh-cartao');
  await assert.rejects(
    call('management.adjustDay', {
      userId: people.find((p) => !p.self && p.tracksTime).id,
      adjustment: { kind: 'justification', workDate, reason: 'Folga combinada' },
    }),
    /ainda não entrou/,
  );
  step('RH acertou o próprio dia, com motivo e original guardado');

  await signOut();
  await firstAccess(employee.username, employee.initial);
  await button('Iniciar expediente').waitFor({ timeout: 20_000 });
  assert.equal(await page.getByRole('link', { name: /^RH/ }).count(), 0);
  const vacation = (await call('clock.getDashboard')).today;
  assert.deepEqual([vacation.exception?.label, vacation.expectedMinutes], ['Férias', 0]);
  await assert.rejects(call('management.getSetup'), /FORBIDDEN/);
  step('quem foi cadastrado entrou, criou a senha e aparece de férias');

  await signOut();
  await firstAccess(owner.username, owner.initial);
  await page.getByRole('link', { name: /^RH/ }).first().waitFor();
  assert.equal(await page.getByRole('link', { name: 'Histórico' }).count(), 0);
  // A outra pessoa do RH define a quem a primeira responde.
  await page.evaluate(() => (location.hash = '#/rh/acessos'));
  await page.getByRole('button', { name: /Editar Helena/ }).waitFor();
  const responsible = (await call('management.staff')).people;
  const boss = responsible.find((p) => p.self);
  const first = responsible.find((p) => p.username === 'helena.prado');
  await call('management.setAccess', {
    userId: first.id,
    access: { roles: first.roles, managerId: boss.id },
  });
  const again = await call('management.resetPassword', { userId: first.id });
  await shot('implantacao-outra-rh');
  await signOut();
  await firstAccess('helena.prado', again.password);
  step('a outra pessoa do RH definiu o gestor da primeira e gerou uma senha nova para ela');
  console.log('E2E da implantação OK');
} catch (error) {
  await shot('falha-implantacao')?.catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  if (api && api.exitCode === null && api.signalCode === null)
    await new Promise((r) => {
      api.once('exit', r);
      api.kill();
    });
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

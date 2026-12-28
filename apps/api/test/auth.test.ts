import { randomUUID } from 'node:crypto';
import { loginResponseSchema } from '@meuponto/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { resetPassword, setDeviceStatus, setUserStatus } from '../src/admin/operations.js';
import { loadConfig } from '../src/config.js';
import { startApi, type TestApi } from './support.js';

let api: TestApi;
beforeAll(async () => void (api = await startApi()));
afterAll(() => api.close());
afterEach(() => {
  api.config.now = () => new Date();
  api.config.devicePolicy = 'warn';
});

const advance = (seconds: number) => {
  const target = api.config.now().getTime() + seconds * 1000;
  api.config.now = () => new Date(target);
};
const pullWith = (accessToken: string) =>
  api.http().get('/sync/pull').set('Authorization', `Bearer ${accessToken}`);
const refresh = (refreshToken: string, deviceId: string) =>
  api.http().post('/auth/refresh').send({ refreshToken, deviceId });

describe('login', () => {
  it('devolve tokens, perfil e situação do dispositivo', async () => {
    const user = await api.newUser();
    const first = await api.login(user.username.toUpperCase(), randomUUID()).expect(200);
    expect(loginResponseSchema.parse(first.body)).toMatchObject({
      deviceStatus: 'primary',
      user: { id: user.id, trackingStartDate: '2026-10-16' },
    });
    const second = await api.login(user.username, randomUUID()).expect(200);
    expect(second.body.deviceStatus).toBe('secondary');
  });

  it('recusa senha errada e usuário inexistente com a mesma resposta', async () => {
    const user = await api.newUser();
    const wrong = await api.login(user.username, randomUUID(), 'errada').expect(401);
    const unknown = await api.login(`${randomUUID()}`, randomUUID()).expect(401);
    expect(wrong.body).toEqual({
      code: 'INVALID_CREDENTIALS',
      message: 'Usuário ou senha incorretos.',
    });
    expect(unknown.body).toEqual(wrong.body);
  });

  it('conta as tentativas pelo IP que a hospedagem informa, quando configurado', async () => {
    const hosted = await startApi({
      clientIpHeader: 'cf-connecting-ip',
      loginLimit: { perAccount: 5, perIp: 2 },
    });
    try {
      const attempt = (clientIp: string) =>
        hosted
          .login(`${randomUUID()}`, randomUUID())
          .set('cf-connecting-ip', clientIp)
          .set('x-forwarded-for', randomUUID());
      for (let i = 0; i < 2; i++) await attempt('203.0.113.1').expect(401);
      await attempt('203.0.113.1').expect(429);
      await attempt('203.0.113.2').expect(401);
    } finally {
      await hosted.close();
    }
  });

  it('limita tentativas por conta', async () => {
    const user = await api.newUser();
    for (let i = 0; i < 5; i++) await api.login(user.username, randomUUID(), 'errada').expect(401);
    const blocked = await api.login(user.username, randomUUID()).expect(429);
    expect(blocked.body.code).toBe('TOO_MANY_ATTEMPTS');
    await api.login((await api.newUser()).username, randomUUID()).expect(200);
  });

  it('DEVICE_POLICY=block recusa o segundo computador, mas não o principal', async () => {
    const s = await api.session();
    api.config.devicePolicy = 'block';
    const refused = await api.login(s.username, randomUUID()).expect(403);
    expect(refused.body.code).toBe('DEVICE_NOT_ALLOWED');
    await api.login(s.username, s.deviceId).expect(200);
    expect(await api.auditOf(s.id)).toContain('auth.device_refused');
  });

  it('dois colaboradores no mesmo computador têm registros independentes', async () => {
    const a = await api.session();
    const b = await api.newUser();
    const other = await api.login(b.username, a.deviceId).expect(200);
    expect(other.body.deviceStatus).toBe('primary');
    await setDeviceStatus(api.db, a.deviceId, 'blocked', a.username);
    await api.login(a.username, a.deviceId).expect(403);
    await refresh(other.body.refreshToken, a.deviceId).expect(200);
  });
});

describe('senha inicial', () => {
  const change = (username: string, password: string, newPassword: string) =>
    api
      .http()
      .post('/auth/password')
      .send({
        username,
        password,
        newPassword,
        device: { id: randomUUID(), name: 'PC', platform: 'win32', appVersion: '1' },
      });

  it('só serve para criar a definitiva, que já entra', async () => {
    const s = await api.session();
    await resetPassword(api.db, s.username, 'inicial-123');
    await pullWith(s.tokens.accessToken).expect(401);

    const refused = await api.login(s.username, s.deviceId, 'inicial-123').expect(403);
    expect(refused.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect(refused.body).not.toHaveProperty('accessToken');

    const { username } = s;
    expect((await change(username, 'errada', 'definitiva-1').expect(401)).body.code).toBe(
      'INVALID_CREDENTIALS',
    );
    await change(username, 'inicial-123', 'inicial-123').expect(400);
    await change(username, 'inicial-123', username).expect(400);

    const changed = await change(username, 'inicial-123', 'definitiva-1').expect(200);
    await pullWith(loginResponseSchema.parse(changed.body).accessToken).expect(200);
    await api.login(username, s.deviceId, 'inicial-123').expect(401);
    await api.login(username, s.deviceId, 'definitiva-1').expect(200);
    expect(await api.auditOf(s.id)).toContain('user.password_changed');
  });

  it('nova senha curta é recusada, e adivinhar a atual tem limite', async () => {
    const user = await api.newUser();
    expect((await change(user.username, 'errada', 'curta').expect(400)).body.code).toBe(
      'VALIDATION',
    );
    for (let i = 0; i < 4; i++) await change(user.username, 'errada', 'definitiva-1').expect(401);
    await change(user.username, 'errada', 'definitiva-1').expect(429);
  });
});

describe('refresh', () => {
  it('gira o token e, no reuso fora do prazo, derruba a família', async () => {
    const { tokens, deviceId, id } = await api.session();
    const next = (await refresh(tokens.refreshToken, deviceId).expect(200)).body;
    expect(next.refreshToken).not.toBe(tokens.refreshToken);
    advance(24 * 3600 + 1);
    await refresh(tokens.refreshToken, deviceId).expect(401);
    await refresh(next.refreshToken, deviceId).expect(401);
    expect(await api.auditOf(id)).toContain('auth.refresh_reused');
  });

  it('tolera a resposta perdida, deixando um só ramo vivo', async () => {
    const { tokens, deviceId, id } = await api.session();
    const lost = (await refresh(tokens.refreshToken, deviceId).expect(200)).body;
    advance(23 * 3600);
    const retried = (await refresh(tokens.refreshToken, deviceId).expect(200)).body;
    await pullWith(retried.accessToken).expect(200);
    const next = (await refresh(retried.refreshToken, deviceId).expect(200)).body;
    // O token da resposta perdida foi substituído: se alguém o usar, é cópia e a sessão cai.
    await refresh(lost.refreshToken, deviceId).expect(401);
    await refresh(next.refreshToken, deviceId).expect(401);
    await pullWith(next.accessToken).expect(401);
    expect(await api.auditOf(id)).toContain('auth.refresh_reused');
  });

  it('repetir o token antigo depois de o novo ser usado é reuso, mesmo no prazo', async () => {
    const { tokens, deviceId } = await api.session();
    const next = (await refresh(tokens.refreshToken, deviceId).expect(200)).body;
    const last = (await refresh(next.refreshToken, deviceId).expect(200)).body;
    await refresh(tokens.refreshToken, deviceId).expect(401);
    await refresh(last.refreshToken, deviceId).expect(401);
    // Uma chamada com o token de acesso novo também prova que a resposta chegou.
    const other = await api.session();
    const received = (await refresh(other.tokens.refreshToken, other.deviceId).expect(200)).body;
    await pullWith(received.accessToken).expect(200);
    await refresh(other.tokens.refreshToken, other.deviceId).expect(401);
  });

  it('exige o mesmo dispositivo, token vigente e logout encerra', async () => {
    const { tokens, deviceId } = await api.session();
    await refresh(tokens.refreshToken, randomUUID()).expect(401);
    await api.http().post('/auth/logout').send({ refreshToken: tokens.refreshToken }).expect(204);
    await refresh(tokens.refreshToken, deviceId).expect(401);
    expect((await pullWith(tokens.accessToken).expect(401)).body.code).toBe('INVALID_TOKEN');
    const other = await api.session();
    advance(61 * 86_400);
    await refresh(other.tokens.refreshToken, other.deviceId).expect(401);
  });
});

describe('acesso revogado', () => {
  it('usuário inativo perde login, refresh e sync na hora', async () => {
    const s = await api.session();
    await setUserStatus(api.db, s.username, 'inactive');
    expect((await api.login(s.username, s.deviceId).expect(403)).body.code).toBe('USER_INACTIVE');
    await refresh(s.tokens.refreshToken, s.deviceId).expect(401);
    expect(
      (await api.http().get('/sync/pull').set('Authorization', s.bearer).expect(403)).body.code,
    ).toBe('USER_INACTIVE');
  });

  it('dispositivo bloqueado e troca de senha', async () => {
    const s = await api.session();
    await setDeviceStatus(api.db, s.deviceId, 'blocked');
    expect(
      (await api.http().get('/sync/pull').set('Authorization', s.bearer).expect(403)).body.code,
    ).toBe('DEVICE_BLOCKED');
    await setDeviceStatus(api.db, s.deviceId, 'primary');
    const again = (await api.login(s.username, s.deviceId).expect(200)).body;
    await resetPassword(api.db, s.username, 'outra-senha');
    await refresh(again.refreshToken, s.deviceId).expect(401);
    await pullWith(again.accessToken).expect(401);
    await api.login(s.username, s.deviceId).expect(401);
  });
});

describe('erros HTTP', () => {
  it('sempre no formato {code, message}', async () => {
    expect((await api.http().get('/nada').expect(404)).body).toEqual({
      code: 'NOT_FOUND',
      message: 'Recurso não encontrado.',
    });
    expect(
      (await api.http().post('/auth/login').send({ username: 'x' }).expect(400)).body.code,
    ).toBe('VALIDATION');
    const malformed = await api
      .http()
      .post('/auth/login')
      .set('Content-Type', 'application/json')
      .send('{oi')
      .expect(400);
    expect(malformed.body).toEqual({ code: 'BAD_REQUEST', message: 'Requisição inválida.' });
    const huge = await api
      .http()
      .post('/sync/push')
      .send({ operations: ['x'.repeat(6_000_000)] })
      .expect(413);
    expect(huge.body.code).toBe('PAYLOAD_TOO_LARGE');
    await api.http().get('/sync/pull').expect(401);
    await api.http().get('/sync/pull').set('Authorization', 'Bearer x.y.z').expect(401);
    await api.http().get('/health').expect(200, { status: 'ok' });
    await api.http().get('/health/database').expect(200, { status: 'ok' });
  });

  it('configuração insegura não sobe', () => {
    const databaseUrl = { DATABASE_URL: 'postgres://x' };
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow('DATABASE_URL');
    expect(() => loadConfig(databaseUrl)).toThrow('JWT_SECRET');
    expect(() => loadConfig({ ...databaseUrl, JWT_SECRET: 'curto' })).toThrow('32');
    const production = { ...databaseUrl, NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(32) };
    expect(loadConfig(production)).toMatchObject({ host: '127.0.0.1', trustProxy: 0 });
    expect(loadConfig({ ...production, HOST: '0.0.0.0' }).host).toBe('0.0.0.0');
    // A CLI usa o banco sem precisar do segredo que assina os tokens.
    expect(loadConfig(databaseUrl, { signsTokens: false }).jwtSecret).toBe('');
  });
});

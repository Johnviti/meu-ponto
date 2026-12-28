import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Database } from '../src/database/database.js';
import { openPostgres } from '../src/database/postgres.js';

const message = (type: string, body: Buffer) => {
  const head = Buffer.alloc(5);
  head.write(type, 'latin1');
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};
const ready = message('Z', Buffer.from('I'));

/** O mínimo do protocolo do PostgreSQL: aceita a conexão e diz "ok" a qualquer comando simples. */
let server: Server;
let db: Database;
const sockets: Socket[] = [];
beforeAll(async () => {
  server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => {});
    socket.once('data', () => {
      socket.write(Buffer.concat([message('R', Buffer.alloc(4)), ready]));
      socket.on('data', (data) => {
        if (data[0] === 0x51)
          socket.write(Buffer.concat([message('C', Buffer.from('OK\0')), ready]));
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  db = await openPostgres(`postgres://u:p@127.0.0.1:${(server.address() as AddressInfo).port}/x`);
});
afterAll(async () => {
  await db.close();
  server.close();
});

// Um 'error' sem ouvinte viraria exceção não tratada, e o vitest reprovaria a execução.
it('conexão derrubada no meio da transação vira erro só dela, e a próxima usa outra conexão', async () => {
  const dropped = db.transaction(async (tx) => {
    sockets.at(-1)!.destroy();
    await sleep(50);
    await tx.exec('select 1');
  });
  await expect(dropped).rejects.toThrow();
  await expect(db.transaction(async (tx) => (await tx.exec('select 1'), 'ok'))).resolves.toBe('ok');
  await expect(db.transaction(async () => 'reaproveitada')).resolves.toBe('reaproveitada');
  expect(sockets).toHaveLength(2);
});

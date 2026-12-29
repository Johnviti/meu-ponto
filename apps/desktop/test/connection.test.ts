import { createServer, type AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { Connection, tcpProbe } from '../electron/core/connection';

function network(local = false) {
  const net = { windows: true, tcp: true, http: true, connects: 0, confirms: 0, renewals: 0 };
  const seen: boolean[] = [];
  const connection = new Connection({
    local,
    isOnline: () => net.windows,
    connect: async () => (net.connects++, net.tcp),
    confirm: async () => (net.confirms++, net.http),
    renew: async () => void net.renewals++,
  });
  connection.onChange = (up) => seen.push(up);
  return { net, seen, connection };
}

describe('conexão', () => {
  it('com tudo bem, só a sonda: nenhuma requisição e nenhum aviso', async () => {
    const { net, seen, connection } = network();
    for (let i = 0; i < 3; i++) await connection.check();
    expect(net).toMatchObject({ connects: 3, confirms: 0, renewals: 0 });
    expect(seen).toEqual([]);
  });

  it('avisa a queda e a volta uma vez, descartando as conexões antigas', async () => {
    const { net, seen, connection } = network();
    net.tcp = net.http = false;
    await connection.check();
    await connection.check();
    expect(connection.up).toBe(false);
    net.tcp = net.http = true;
    await connection.check();
    await connection.check();
    expect(seen).toEqual([false, true]);
    expect(net.renewals).toBe(1);
  });

  it('uma falha isolada da sonda não vira aviso', async () => {
    const { net, seen, connection } = network();
    net.http = false;
    net.tcp = false;
    const check = connection.check();
    net.tcp = true;
    await check;
    expect(seen).toEqual([]);
  });

  it('atrás de proxy a sonda deixa de decidir e não repete a requisição', async () => {
    const { net, seen, connection } = network();
    net.tcp = false;
    for (let i = 0; i < 5; i++) await connection.check();
    expect(net.confirms).toBe(1);
    expect(seen).toEqual([]);

    net.http = false;
    await connection.check();
    expect(connection.up).toBe(true);
    await connection.check(true);
    expect(connection.up).toBe(false);
    net.http = true;
    await connection.check();
    expect(seen).toEqual([false, true]);
  });

  it('Windows sem rede vale na hora, sem sondar', async () => {
    const { net, seen, connection } = network();
    net.windows = false;
    await connection.check();
    expect(seen).toEqual([false]);
    expect(net.connects).toBe(0);
  });

  it('uma resposta do servidor desfaz o aviso', async () => {
    const { net, seen, connection } = network();
    net.tcp = net.http = false;
    await connection.check();
    connection.responded();
    expect(seen).toEqual([false, true]);
  });

  it('servidor na própria máquina não depende da rede', async () => {
    const { net, seen, connection } = network(true);
    net.windows = net.tcp = net.http = false;
    await connection.check();
    expect(connection.up).toBe(true);
    expect(seen).toEqual([]);
  });

  it('conferências simultâneas viram uma', async () => {
    const { net, connection } = network();
    await Promise.all([connection.check(), connection.check(), connection.check()]);
    expect(net.connects).toBe(1);
  });
});

describe('sonda TCP', () => {
  it('conecta sem enviar nada; porta fechada e nome inexistente falham', async () => {
    let received = 0;
    const server = createServer((socket) => {
      socket.on('data', (data) => (received += data.length));
      socket.on('error', () => {});
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    expect(await tcpProbe(`http://127.0.0.1:${port}`)()).toBe(true);
    expect(await tcpProbe(`http://localhost:${port}/api`)()).toBe(true);
    await new Promise((resolve) => server.close(resolve));
    expect(received).toBe(0);
    expect(await tcpProbe(`http://127.0.0.1:${port}`)()).toBe(false);
    expect(await tcpProbe('https://nao-existe.invalid')()).toBe(false);
  });
});

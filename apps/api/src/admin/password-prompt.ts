import { SetupError } from '../config.js';

/** Nunca por argumento: ficaria no histórico do terminal e na lista de processos. */
export async function readNewPassword(): Promise<string> {
  const fromEnv = process.env.MEUPONTO_PASSWORD;
  if (fromEnv) return fromEnv;
  if (!process.stdin.isTTY)
    throw new SetupError(
      'Sem terminal interativo: defina a variável de ambiente MEUPONTO_PASSWORD.',
    );
  const password = await promptHidden('Senha: ');
  if ((await promptHidden('Repita a senha: ')) !== password)
    throw new SetupError('As senhas não conferem.');
  return password;
}

function promptHidden(label: string): Promise<string> {
  const { stdin, stdout } = process;
  stdout.write(label);
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  stdin.resume();
  return new Promise((resolve, reject) => {
    let typed = '';
    const finish = (action: () => void) => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
      action();
    };
    // Um evento pode trazer vários caracteres (texto colado).
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') return finish(() => resolve(typed));
        if (char === '\u0003') return finish(() => reject(new SetupError('Cancelado.')));
        if (char === '\b' || char === '\u007f') typed = [...typed].slice(0, -1).join('');
        else if (char >= ' ') typed += char;
      }
    };
    stdin.on('data', onData);
  });
}

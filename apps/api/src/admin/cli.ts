import { loadConfig, loadRootEnv, SetupError } from '../config.js';
import { openDatabase } from '../database/database.js';
import { migrate } from '../database/migrate.js';
import { commands, HELP } from './commands.js';
import { askConfirmation, createOutput } from './output.js';

async function main(): Promise<void> {
  const [name = 'help', ...args] = process.argv.slice(2);
  if (['help', '--help', '-h'].includes(name)) return console.log(HELP);
  const selected = commands[name];
  if (!selected)
    throw new SetupError(`Comando desconhecido: ${name}. Use "help" para ver a lista.`);
  loadRootEnv();
  const config = loadConfig(process.env, { signsTokens: false });
  selected.check?.(config);
  const db = await openDatabase(config);
  try {
    await migrate(db);
    await selected.run({ db, config, out: createOutput(console), confirm: askConfirmation }, args);
  } finally {
    await db.close();
  }
}

main().catch((error: NodeJS.ErrnoException) => {
  const usage = error.code?.startsWith('ERR_PARSE_ARGS');
  console.error(
    error instanceof SetupError
      ? error.message
      : usage
        ? `Opção inválida. ${error.message}`
        : error,
  );
  process.exitCode = 1;
});

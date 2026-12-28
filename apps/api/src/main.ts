import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { createApp } from './app.js';
import { loadConfig, loadRootEnv, SetupError } from './config.js';
import { openDatabase } from './database/database.js';
import { migrate } from './database/migrate.js';

async function main(): Promise<void> {
  loadRootEnv();
  const config = loadConfig();
  const db = await openDatabase(config);
  try {
    const applied = await migrate(db);
    const logger = new Logger('API');
    if (applied.length) logger.log(`Migrations aplicadas: ${applied.join(', ')}`);
    const app = await createApp(config, db);
    await app.listen(config.port, config.host);
    logger.log(
      `Ouvindo em http://${config.host}:${config.port} (${config.databaseUrl ? 'PostgreSQL' : 'PGlite'})`,
    );

    const stop = () =>
      void app
        .close()
        .finally(() => db.close())
        .finally(() => process.exit(0));
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  } catch (error) {
    await db.close();
    throw error;
  }
}

main().catch((error: NodeJS.ErrnoException) => {
  if (error instanceof SetupError) console.error(error.message);
  else if (error.code === 'EADDRINUSE')
    console.error('A porta configurada em PORT já está em uso.');
  else if (error.code === 'EADDRNOTAVAIL')
    console.error('O endereço em HOST não pertence a esta máquina.');
  else console.error('Falha ao iniciar a API:', error);
  process.exit(1);
});

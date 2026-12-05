import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';

async function main() {
  const env = loadEnv();
  const {
    app,
    mongo,
    metricsCollector,
    healthCheckService,
    alertsService,
    backupService,
    ptyManager,
    bootstrapLocalAuth,
  } = await buildApp(env);

  // Conexão não-bloqueante com MongoDB (graceful degradation)
  await mongo.connect();
  // Bootstrap local (se configurado via env) só roda DEPOIS de conectar ao MongoDB para nunca sobrescrever usuários existentes
  await bootstrapLocalAuth();
  await metricsCollector.start();
  await healthCheckService.start();
  await alertsService.start();
  backupService.start();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'Encerrando VM Control v2...');
    backupService.stop();
    alertsService.stop();
    metricsCollector.stop();
    healthCheckService.stop();
    ptyManager.killAll();
    await app.close();
    await mongo.disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: env.HOST, port: env.PORT });
  app.log.info(
    {
      host: env.HOST,
      port: env.PORT,
      env: env.NODE_ENV,
      mongo: mongo.getState().status,
    },
    'VM Control v2 API operacional',
  );
}

main().catch((err) => {
  console.error('Falha fatal na inicialização:', err);
  process.exit(1);
});

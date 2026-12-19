const config = require('./config');
const { createApp } = require('./app');
const store = require('./store');
const service = require('./service');

const app = createApp();
const server = app.listen(config.PORT, config.HOST, () => {
  console.log(`\nTikTok Liked Player läuft auf http://localhost:${config.PORT}`);
  console.log(` Datenverzeichnis: ${config.DATA_DIR}`);
  if (!config.APP_PASSWORD) {
    console.log(' Hinweis: Kein APP_PASSWORD gesetzt. Lokal okay – bei öffentlichem Hosting bitte setzen.');
  }
  void autoConnect();
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${config.PORT} ist bereits belegt. Setze PORT=<anderer Port> und starte erneut.`);
  } else {
    console.error('Serverfehler:', err);
  }
  process.exit(1);
});

async function autoConnect() {
  if (!config.AUTO_USERNAME || !config.AUTO_COOKIES) return;
  const state = store.loadState();
  if (state.connectedAt && Array.isArray(state.cookies) && state.cookies.length) {
    console.log(`[auto-connect] Bereits verbunden als @${state.username}.`);
    return;
  }

  service.setAutoConnectPending(true);
  try {
    const cookiesInput = service.normalizeEnvCookies(config.AUTO_COOKIES);
    const result = await service.connectAccount({
      username: config.AUTO_USERNAME,
      cookiesInput,
    });
    console.log(`[auto-connect] Verbunden als @${result.username} (${result.count} Likes).`);
    if (result.warning) console.warn(`[auto-connect] ${result.warning}`);
  } catch (err) {
    console.warn(`[auto-connect] Fehlgeschlagen: ${err.message}`);
  } finally {
    service.setAutoConnectPending(false);
  }
}


import { createServer } from 'node:http';
import { Altcha } from './altcha.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { GitHubClient } from './github.js';
import { Registry } from './registry.js';

const config = loadConfig();
const github = new GitHubClient(config.github);
const app = createApp({
  config,
  altcha: new Altcha(config.altcha),
  registry: new Registry(config.registry),
  github,
});

const server = createServer(app);
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.listen(config.port, () => {
  const auth = config.dryRun ? 'dry run, no issues opened' : github.usesApp ? `GitHub App ${config.github.appId}` : 'GitHub token';
  console.info(`fhir.ch feedback backend listening on port ${config.port} (${auth})`);
});

function shutdown(signal) {
  console.info(`${signal} received, shutting down`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

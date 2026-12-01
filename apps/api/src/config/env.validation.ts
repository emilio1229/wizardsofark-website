export function validateEnv(config: Record<string, unknown>): Record<string, unknown> {
  const databaseUrl = config.DATABASE_URL;
  if (!databaseUrl || String(databaseUrl).trim() === '') {
    throw new Error('Invalid API configuration: DATABASE_URL is required');
  }

  const port = config.PORT !== undefined ? Number(config.PORT) : 3001;
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error('Invalid API configuration: PORT must be a positive integer');
  }

  const pollInterval = Number(
    config.ARK_SERVER_POLL_INTERVAL ??
      (config.POLL_INTERVAL_SECONDS !== undefined
        ? Number(config.POLL_INTERVAL_SECONDS) * 1000
        : 60_000),
  );
  if (!Number.isFinite(pollInterval) || pollInterval < 1000) {
    throw new Error(
      'Invalid API configuration: ARK_SERVER_POLL_INTERVAL must be >= 1000 (ms)',
    );
  }

  const arkStatusApiKey = String(config.ARKSTATUS_API_KEY ?? '').trim();
  if (!arkStatusApiKey) {
    throw new Error(
      'Invalid API configuration: ARKSTATUS_API_KEY is required (ArkStatus is the only server source)',
    );
  }

  return config;
}

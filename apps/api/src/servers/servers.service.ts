import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  ActivityCell,
  ActivityDayTotal,
  ActivityPeak,
  LiveServer,
  MasterListStatus,
  ServerActivityResponse,
  ServersNetworkResponse,
  ServerStatus,
} from '@woa/shared';
import {
  SERVER_PROVIDER,
  type ServerProvider,
} from './providers/server-provider.interface';
import type {
  KnownServerRecord,
  MeaningfulServerChange,
  ParsedServer,
  PollHealth,
  StatusTransitionRecord,
} from './types';
import { compareServersByMapOrder } from './utils/ordering';
import {
  calculatePlayerUtilization,
  summarisePlayers,
} from './utils/player-stats';


export type PollOnceResult = {
  ok: boolean;
  matched: number;
  skipped: number;
  rosterChanged?: boolean;
  error?: string;
  changes: MeaningfulServerChange[];
};

@Injectable()
export class ServersService {
  private readonly logger = new Logger(ServersService.name);
  private servers = new Map<string, KnownServerRecord>();
  private readonly transitions = new Map<string, StatusTransitionRecord[]>();
  private readonly meta = new Map<string, string>();
  private readonly activity = new Map<string, Map<string, { dow: number; hour: number; players: number; utilization: number; utilizationSamples: number; samples: number; capturedAt: number }>>();

  constructor(
    private readonly configService: ConfigService,
    @Inject(SERVER_PROVIDER) private readonly serverProvider: ServerProvider,
  ) {}

  private get config() {
    return {
      serverNameFilter: this.configService.get<string>('serverNameFilter', 'The Wizards Of Ark'),
      masterListStaleSeconds: this.configService.get<number>('masterListStaleSeconds', 180),
      mapOrder: this.configService.get<string[]>('mapOrder', []),
    };
  }

  async pollOnce(now = new Date()): Promise<PollOnceResult> {
    try {
      const matched = await this.serverProvider.fetchServers();
      const { changes, rosterChanged } = this.applySuccessfulPoll(matched, now);
      await this.setPollSuccess(now);
      return { ok: true, matched: matched.length, skipped: 0, changes, rosterChanged };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown server poll failure';
      const health = await this.getPollHealth();
      await this.setPollFailure(now, message, health.consecutiveFailures + 1);
      // Critical: do not mutate per-server statuses on master-list failure.
      this.logger.error(`Server poll failed; retaining prior server states: ${message}`);
      return { ok: false, matched: 0, skipped: 0, error: message, changes: [] };
    }
  }

  async getServersPayload(now = new Date()): Promise<ServersNetworkResponse> {
    return this.buildPayload(now);
  }

  async getServerById(id: string, now = new Date()): Promise<LiveServer | null> {
    const payload = await this.getServersPayload(now);
    return payload.servers.find((server) => server.id === id) ?? null;
  }

  async getServerStatus(id: string, now = new Date()) {
    const server = await this.getServerById(id, now);
    if (!server) {
      return null;
    }
    return {
      id: server.id,
      status: server.status,
      players: server.players,
      maxPlayers: server.maxPlayers,
      lastChecked: server.lastChecked,
      lastSeen: server.lastSeen,
      missingSince: server.missingSince,
      statusExplanation: statusExplanation(server.status),
      statusHistory: server.statusHistory,
    };
  }

  async getServerActivity(
    id: string,
    windowDays = 28,
  ): Promise<ServerActivityResponse | null> {
    const server = await this.getServerById(id);
    if (!server) {
      return null;
    }

    const until = new Date();
    const since = new Date(until.getTime() - windowDays * 24 * 60 * 60 * 1000);

    const buckets = new Map<string, { dow: number; hour: number; players: number; utilization: number; utilizationSamples: number; samples: number }>();
    for (const sample of this.activity.get(id)?.values() ?? []) {
      if (sample.capturedAt < since.getTime()) continue;
      const key = `${sample.dow}:${sample.hour}`;
      const bucket = buckets.get(key) ?? { dow: sample.dow, hour: sample.hour, players: 0, utilization: 0, utilizationSamples: 0, samples: 0 };
      bucket.players += sample.players;
      bucket.utilization += sample.utilization;
      bucket.utilizationSamples += sample.utilizationSamples;
      bucket.samples += sample.samples;
      buckets.set(key, bucket);
    }
    const rows = [...buckets.values()].map((bucket) => ({
      dow: bucket.dow, hour: bucket.hour, samples: bucket.samples,
      avg_players: bucket.players / bucket.samples,
      avg_util: bucket.utilizationSamples ? bucket.utilization / bucket.utilizationSamples : null,
    }));

    const byKey = new Map(rows.map((r) => [`${Number(r.dow)}:${Number(r.hour)}`, r]));
    const cells: ActivityCell[] = [];
    const perDaySamples = new Array(7).fill(0);
    const perDayPlayerSum = new Array(7).fill(0);

    for (let dow = 0; dow < 7; dow += 1) {
      for (let hour = 0; hour < 24; hour += 1) {
        const row = byKey.get(`${dow}:${hour}`);
        const samples = row ? Number(row.samples) : 0;
        const avgPlayers = row ? round1(Number(row.avg_players)) : 0;

        cells.push({
          dow,
          hour,
          avgPlayers,
          avgUtilization:
            row && row.avg_util !== null ? round3(Number(row.avg_util)) : null,
          samples,
        });

        if (samples > 0) {
          perDaySamples[dow] += 1;
          perDayPlayerSum[dow] += avgPlayers;
        }
      }
    }

    const perDay: ActivityDayTotal[] = Array.from({ length: 7 }, (_, dow) => ({
      dow,
      avgPlayers:
        perDaySamples[dow] > 0
          ? round1(perDayPlayerSum[dow] / perDaySamples[dow])
          : 0,
      samples: perDaySamples[dow],
    }));

    const withData = cells.filter((cell) => cell.samples > 0);
    const rank = (sorted: ActivityCell[]): ActivityPeak | null =>
      sorted[0]
        ? {
            dow: sorted[0].dow,
            hour: sorted[0].hour,
            avgPlayers: sorted[0].avgPlayers,
            samples: sorted[0].samples,
          }
        : null;

    return {
      serverId: id,
      gridTimezone: 'UTC',
      windowDays,
      since: withData.length > 0 ? since.toISOString() : null,
      until: withData.length > 0 ? until.toISOString() : null,
      totalSamples: cells.reduce((sum, cell) => sum + cell.samples, 0),
      maxPlayers: server.maxPlayers ?? 0,
      cells,
      perDay,
      busiest: rank([...withData].sort((a, b) => b.avgPlayers - a.avgPlayers)),
      quietest: rank([...withData].sort((a, b) => a.avgPlayers - b.avgPlayers)),
    };
  }

  private applySuccessfulPoll(liveServers: ParsedServer[], now: Date) {
    const current = new Map<string, KnownServerRecord>();
    const changes: MeaningfulServerChange[] = [];

    for (const live of liveServers) {
      if (current.has(live.id)) {
        continue;
      }

      const existing = this.servers.get(live.id);
      const previousStatus = existing?.status ?? null;
      const previousPlayers = existing?.players ?? null;
      const record: KnownServerRecord = {
        ...live,
        firstSeen: existing?.firstSeen ?? now,
        lastSeen: live.status === 'online' ? now : existing?.lastSeen ?? null,
        lastChecked: now,
        missingSince: live.status === 'offline' ? existing?.missingSince ?? now : null,
      };
      current.set(live.id, record);

      if (previousStatus !== live.status) {
        this.insertTransition({
          serverId: live.id,
          fromStatus: previousStatus,
          toStatus: live.status,
          observedAt: now,
          note: 'Reported by ArkStatus',
        });
      }

      if (previousStatus !== live.status || previousPlayers !== live.players) {
        this.writeSnapshot(record);
        changes.push({
          serverId: live.id,
          previousStatus,
          nextStatus: live.status,
          previousPlayers,
          nextPlayers: live.players,
          discovered: !existing,
        });
      }
    }

    let rosterChanged = changes.some((change) => change.discovered);
    for (const id of this.servers.keys()) {
      if (!current.has(id)) {
        rosterChanged = true;
        this.transitions.delete(id);
        this.activity.delete(id);
      }
    }

    this.servers = current;
    return { changes, rosterChanged };
  }

  private async buildPayload(now: Date): Promise<ServersNetworkResponse> {
    const health = await this.getPollHealth();
    const masterListStatus = this.resolveMasterListStatus(health.lastSuccessfulPollAt, now);
    const known = (await this.listServers()).sort((a, b) =>
      compareServersByMapOrder(a, b, this.config.mapOrder),
    );
    const historyByServer = await this.listTransitionsForServers(
      known.map((server) => server.id),
    );

    const apiServers: LiveServer[] = known.map((server) =>
      this.toApiServer(server, historyByServer),
    );
    const playerTotals = summarisePlayers(
      apiServers.map((server) => ({
        players: server.players,
        maxPlayers: server.maxPlayers,
        status: server.status,
      })),
    );

    const summary = {
      totalServers: apiServers.length,
      online: apiServers.filter((server) => server.status === 'online').length,
      restarting: apiServers.filter((server) => server.status === 'restarting').length,
      possiblyUpdating: apiServers.filter((server) => server.status === 'possibly_updating')
        .length,
      offline: apiServers.filter((server) => server.status === 'offline').length,
      currentPlayers: playerTotals.currentPlayers,
      maxPlayers: playerTotals.maxPlayers,
    };

    return {
      network: this.config.serverNameFilter,
      lastUpdated: health.lastAttemptAt?.toISOString() ?? null,
      lastSuccessfulPoll: health.lastSuccessfulPollAt?.toISOString() ?? null,
      masterListStatus,
      dataStale: masterListStatus !== 'healthy',
      summary,
      servers: apiServers,
    };
  }

  private toApiServer(
    server: KnownServerRecord,
    historyByServer: Map<string, StatusTransitionRecord[]>,
  ): LiveServer {
    const history = historyByServer.get(server.id) ?? [];
    return {
      id: server.id,
      name: server.name,
      map: server.mapDisplayName,
      mapId: server.mapId,
      mapName: server.mapName,
      ip: server.ip,
      gamePort: server.gamePort,
      queryPort: server.queryPort,
      players: server.players,
      maxPlayers: server.maxPlayers,
      playerUtilization: calculatePlayerUtilization(server.players, server.maxPlayers),
      status: server.status,
      version: server.version,
      ping: server.ping,
      clusterId: server.clusterId,
      isPve: server.isPve,
      firstSeen: server.firstSeen.toISOString(),
      lastSeen: server.lastSeen?.toISOString() ?? null,
      lastChecked: server.lastChecked.toISOString(),
      missingSince: server.missingSince?.toISOString() ?? null,
      statusHistory: history.map((entry) => ({
        fromStatus: entry.fromStatus,
        toStatus: entry.toStatus,
        observedAt: entry.observedAt.toISOString(),
        note: entry.note,
      })),
    };
  }

  private resolveMasterListStatus(
    lastSuccessfulPollAt: Date | null,
    now: Date,
  ): MasterListStatus {
    if (!lastSuccessfulPollAt) {
      return 'unavailable';
    }

    const ageSeconds = (now.getTime() - lastSuccessfulPollAt.getTime()) / 1000;
    if (ageSeconds <= this.config.masterListStaleSeconds) {
      return 'healthy';
    }
    if (ageSeconds <= this.config.masterListStaleSeconds * 5) {
      return 'stale';
    }
    return 'unavailable';
  }

  private async listServers(): Promise<KnownServerRecord[]> {
    return [...this.servers.values()];
  }

  private insertTransition(input: {
    serverId: string;
    fromStatus: ServerStatus | null;
    toStatus: ServerStatus;
    observedAt: Date;
    note?: string | null;
  }): void {
    const history = this.transitions.get(input.serverId) ?? [];
    history.unshift({ ...input, id: 0, note: input.note ?? null });
    this.transitions.set(input.serverId, history.slice(0, 12));
  }

  private async listTransitionsForServers(serverIds: string[]): Promise<Map<string, StatusTransitionRecord[]>> {
    return new Map(serverIds.map((id) => [id, this.transitions.get(id) ?? []]));
  }

  private writeSnapshot(server: KnownServerRecord): void {
    const at = server.lastChecked;
    const samples = this.activity.get(server.id) ?? new Map();
    const key = at.toISOString().slice(0, 13);
    const bucket = samples.get(key) ?? { dow: at.getUTCDay(), hour: at.getUTCHours(), players: 0, utilization: 0, utilizationSamples: 0, samples: 0, capturedAt: at.getTime() };
    const utilization = calculatePlayerUtilization(server.players, server.maxPlayers);
    bucket.players += server.status === 'online' ? server.players ?? 0 : 0;
    bucket.utilization += server.status === 'online' ? utilization ?? 0 : 0;
    bucket.utilizationSamples += utilization === null ? 0 : 1;
    bucket.samples += 1;
    samples.set(key, bucket);
    const cutoff = at.getTime() - 28 * 24 * 60 * 60 * 1000;
    for (const [hour, sample] of samples) {
      if (sample.capturedAt < cutoff) samples.delete(hour);
    }
    this.activity.set(server.id, samples);
  }

  private async getPollHealth(): Promise<PollHealth> {
    const map = this.meta;

    return {
      lastAttemptAt: fromIso(map.get('last_attempt_at')),
      lastSuccessfulPollAt: fromIso(map.get('last_successful_poll_at')),
      lastError: map.get('last_error') || null,
      consecutiveFailures: map.get('consecutive_failures')
        ? Number(map.get('consecutive_failures')) || 0
        : 0,
    };
  }

  private async setPollSuccess(at: Date): Promise<void> {
    await this.setMeta('last_attempt_at', at.toISOString());
    await this.setMeta('last_successful_poll_at', at.toISOString());
    await this.setMeta('last_error', '');
    await this.setMeta('consecutive_failures', '0');
  }

  private async setPollFailure(
    at: Date,
    errorMessage: string,
    consecutiveFailures: number,
  ): Promise<void> {
    await this.setMeta('last_attempt_at', at.toISOString());
    await this.setMeta('last_error', errorMessage.slice(0, 500));
    await this.setMeta('consecutive_failures', String(consecutiveFailures));
  }

  private async setMeta(key: string, value: string): Promise<void> {
    this.meta.set(key, value);
  }
}

export function statusExplanation(status: ServerStatus): string | null {
  return status === 'offline' ? 'ArkStatus reports this server as offline.' : null;
}

function fromIso(value: string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Round to 1dp for player averages (display precision). */
function round1(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : 0;
}

/** Round to 3dp for utilisation ratios (0–1). */
function round3(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0;
}

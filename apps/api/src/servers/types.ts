import type { LiveServerStatus } from '@woa/shared';

export type ServerStatus = LiveServerStatus;

export type ParsedServer = {
  id: string;
  sessionId: string | null;
  name: string;
  sessionName: string | null;
  mapName: string | null;
  mapDisplayName: string;
  mapId: string;
  ip: string;
  gamePort: number;
  queryPort: number | null;
  players: number;
  maxPlayers: number;
  version: string | null;
  ping: number | null;
  clusterId: string | null;
  isPve: boolean | null;
  status: 'online' | 'offline';
};

export type KnownServerRecord = ParsedServer & {
  firstSeen: Date;
  lastSeen: Date | null;
  lastChecked: Date;
  missingSince: Date | null;
};

export type StatusTransitionRecord = {
  id: number;
  serverId: string;
  fromStatus: ServerStatus | null;
  toStatus: ServerStatus;
  observedAt: Date;
  note: string | null;
};

export type PollHealth = {
  lastAttemptAt: Date | null;
  lastSuccessfulPollAt: Date | null;
  lastError: string | null;
  consecutiveFailures: number;
};

export type MeaningfulServerChange = {
  serverId: string;
  previousStatus: ServerStatus | null;
  nextStatus: ServerStatus;
  previousPlayers: number | null;
  nextPlayers: number | null;
  discovered: boolean;
};

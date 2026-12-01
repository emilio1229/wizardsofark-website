import { ConfigService } from '@nestjs/config';
import { ServersService } from './servers.service';
import { parseArkStatusServer } from './providers/arkstatus-parser';

const server = (mode: string, id: number, players: number) => parseArkStatusServer({
  id, name: `The Wizards Of Ark ${mode}`, ip: '127.0.0.1', port: 7777 + id,
  map: 'Ragnarok_WP', game_mode: mode, players, max_players: 32,
})!;

describe('in-memory server monitor', () => {
  it('serves live modes and totals without SQL, and retains data on upstream failure', async () => {
    const provider = { fetchServers: jest.fn().mockResolvedValue([server('PVE', 1, 4), server('PVP', 2, 7)]) };
    const service = new ServersService(new ConfigService(), provider);
    const at = new Date();
    expect((await service.pollOnce(at)).ok).toBe(true);
    const payload = await service.getServersPayload(at);
    expect(payload.summary.currentPlayers).toBe(11);
    expect(payload.servers.map((entry) => entry.isPve)).toEqual(expect.arrayContaining([true, false]));
    provider.fetchServers.mockRejectedValueOnce(new Error('upstream unavailable'));
    expect((await service.pollOnce(at)).ok).toBe(false);
    expect((await service.getServersPayload(at)).servers).toEqual(payload.servers);
    const activity = await service.getServerActivity(payload.servers[0].id);
    expect(activity?.totalSamples).toBe(1);
    // A fresh process starts without a persisted server list.
    expect((await new ServersService(new ConfigService(), provider).getServersPayload(at)).servers).toEqual([]);
  });

  it('replaces the old address after a host move and clears an empty roster', async () => {
    const original = server('PVE', 1, 4);
    const replacement = server('PVE', 2, 7);
    const provider = { fetchServers: jest.fn().mockResolvedValue([original]) };
    const service = new ServersService(new ConfigService(), provider);

    await service.pollOnce();
    provider.fetchServers.mockResolvedValue([replacement]);
    await service.pollOnce();

    const payload = await service.getServersPayload();
    expect(payload.servers.map(({ id }) => id)).toEqual([replacement.id]);
    expect(payload.summary.currentPlayers).toBe(7);
    expect(await service.getServerById(original.id)).toBeNull();

    provider.fetchServers.mockResolvedValue([]);
    expect((await service.pollOnce()).rosterChanged).toBe(true);
    expect((await service.getServersPayload()).servers).toEqual([]);
  });

  it('keeps distinct addresses returned with the same name, map, and mode', async () => {
    const first = server('PVE', 1, 4);
    const second = server('PVE', 2, 7);
    const provider = { fetchServers: jest.fn().mockResolvedValue([first, second, first]) };
    const service = new ServersService(new ConfigService(), provider);

    expect((await service.pollOnce()).changes).toHaveLength(2);
    const payload = await service.getServersPayload();
    expect(payload.servers.map(({ id }) => id).sort()).toEqual([first.id, second.id].sort());
    expect(payload.summary.currentPlayers).toBe(11);
  });

  it('retains returned offline servers and records the reported status transition', async () => {
    const online = server('PVE', 1, 4);
    const provider = { fetchServers: jest.fn().mockResolvedValue([online]) };
    const service = new ServersService(new ConfigService(), provider);
    await service.pollOnce();
    provider.fetchServers.mockResolvedValue([{ ...online, status: 'offline' }]);
    await service.pollOnce();

    const payload = await service.getServersPayload();
    expect(payload.summary.currentPlayers).toBe(0);
    expect(payload.servers[0].status).toBe('offline');
    expect(payload.servers[0].statusHistory[0].toStatus).toBe('offline');
  });
});

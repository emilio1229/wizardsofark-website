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

  it('excludes missing servers from online player totals and records transitions', async () => {
    const provider = { fetchServers: jest.fn().mockResolvedValue([server('PVE', 1, 4)]) };
    const service = new ServersService(new ConfigService(), provider);
    const at = new Date();
    await service.pollOnce(at);
    provider.fetchServers.mockResolvedValue([]);
    await service.pollOnce(new Date(at.getTime() + 60_000));
    const payload = await service.getServersPayload();
    expect(payload.summary.currentPlayers).toBe(0);
    expect(payload.servers[0].status).toBe('restarting');
    expect(payload.servers[0].statusHistory[0].toStatus).toBe('restarting');
  });
});

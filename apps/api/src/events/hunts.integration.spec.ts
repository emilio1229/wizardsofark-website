import { randomUUID } from 'node:crypto';
import { AuthService } from '../auth/auth.service';
import { UsersService } from '../users/users.service';
import { PrismaService } from '../database/prisma.service';
import { HuntsService } from './hunts.service';

// Run only against an explicitly supplied, migrated disposable test database.
const databaseUrl = process.env.HUNT_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;
const codes = ['EXAMPLE-A', 'EXAMPLE-B', 'EXAMPLE-C', 'EXAMPLE-D'];

integration('Hunts with PostgreSQL transactions', () => {
  let db: PrismaService;
  let hunts: HuntsService;
  const events: string[] = [];
  const users: string[] = [];
  const actor = randomUUID();
  const beforeKey = process.env.HUNT_HMAC_KEY;
  const ticketUrl = 'https://discord.com/channels/1428105944373526610/1436075078428135504';

  beforeAll(() => {
    process.env.HUNT_HMAC_KEY = randomUUID() + randomUUID();
    db = new PrismaService({ datasourceUrl: databaseUrl });
    hunts = new HuntsService(db);
  });

  afterAll(async () => {
    if (beforeKey === undefined) delete process.env.HUNT_HMAC_KEY;
    else process.env.HUNT_HMAC_KEY = beforeKey;
    await db.huntAudit.deleteMany({ where: { eventId: { in: events } } });
    await db.huntClaim.deleteMany({ where: { eventId: { in: events } } });
    await db.huntEvent.deleteMany({ where: { id: { in: events } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  async function create(status = 'ACTIVE', startsAt: string | null = null) {
    const event = await hunts.saveEvent(actor, {
      slug: 'test-' + randomUUID(), title: 'Test', chapter: 'Chapter', description: 'Description', riddle: 'Riddle',
      rules: ['Rule'], reward: 'Test reward', startsAt, endsAt: null, maximumWinners: 1, status, codes,
    });
    events.push(event.id);
    return event;
  }

  it('manages password accounts, preserves permissions and revokes sessions after reset or deletion', async () => {
    const role = await db.role.upsert({ where: { name: 'admin' }, create: { name: 'admin' }, update: {} });
    const password = 'temporary password sample';
    const nextPassword = 'replacement password sample';
    const username = 'admin-' + randomUUID().slice(0, 16);
    const auth = new AuthService(db);
    const previousUsername = process.env.AUTH_BOOTSTRAP_USERNAME;
    const previousPassword = process.env.AUTH_BOOTSTRAP_PASSWORD;
    try {
      process.env.AUTH_BOOTSTRAP_USERNAME = username;
      process.env.AUTH_BOOTSTRAP_PASSWORD = password;
      await auth.onModuleInit();
      process.env.AUTH_BOOTSTRAP_PASSWORD = nextPassword;
      await auth.onModuleInit();
    } finally {
      if (previousUsername === undefined) delete process.env.AUTH_BOOTSTRAP_USERNAME;
      else process.env.AUTH_BOOTSTRAP_USERNAME = previousUsername;
      if (previousPassword === undefined) delete process.env.AUTH_BOOTSTRAP_PASSWORD;
      else process.env.AUTH_BOOTSTRAP_PASSWORD = previousPassword;
    }
    const admin = await db.user.findUniqueOrThrow({ where: { loginName: username } });
    users.push(admin.id);
    const accounts = new UsersService(db, auth);
    const { token } = await auth.login(username.toUpperCase(), password);
    await expect(auth.login(username, 'invalid')).rejects.toMatchObject({ status: 401 });
    await expect(accounts.createUser(undefined, 'other-test', password)).rejects.toMatchObject({ status: 401 });

    const memberName = 'test-' + randomUUID();
    const member = await accounts.createUser(token, memberName, password);
    users.push(member.id);
    expect(member).not.toHaveProperty('passwordHash');
    await expect(accounts.createUser(token, memberName.toUpperCase(), password)).rejects.toMatchObject({ status: 409 });
    const memberToken = (await auth.login(memberName, password)).token;
    await expect(accounts.assignUserRole(memberToken, member.id, role.id)).rejects.toMatchObject({ status: 403 });

    const renamed = 'new-' + randomUUID();
    await accounts.editUser(token, member.id, renamed);
    await expect(auth.getUserFromSession(memberToken)).resolves.toMatchObject({ id: member.id, username: renamed });
    await accounts.editUser(token, member.id, renamed, nextPassword);
    await expect(auth.getUserFromSession(memberToken)).rejects.toMatchObject({ status: 401 });
    await expect(auth.login(renamed, password)).rejects.toMatchObject({ status: 401 });
    const renewed = await auth.login(renamed, nextPassword);
    await accounts.assignUserRole(token, member.id, role.id);
    await expect(auth.getUserFromSession(renewed.token)).resolves.toMatchObject({ role: 'admin' });
    await accounts.deleteUser(token, member.id);
    await expect(auth.getUserFromSession(renewed.token)).rejects.toMatchObject({ status: 401 });
    await expect(accounts.deleteUser(token, admin.id)).rejects.toMatchObject({ status: 403 });
    await auth.logout(token);
    await expect(auth.getUserFromSession(token)).rejects.toMatchObject({ status: 401 });
  });

  it('returns one claim for the first correct submission and closes the event to all later submissions', async () => {
    const event = await create();
    const submitted = { codes: codes.map((code) => ' ' + code.toLowerCase() + ' ') };
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) => hunts.verify(event.slug, 'guest:' + i, null, 'local', submitted)),
    );
    const issued = results.filter((result) => result.status === 'fulfilled');
    expect(issued).toHaveLength(1);
    expect(issued[0].value).toEqual({ kind: 'success' });
    for (const result of results) {
      if (result.status === 'rejected') expect(result.reason).toMatchObject({ status: 409 });
    }
    const claims = await hunts.listClaims(event.id);
    expect(claims).toHaveLength(1);
    await expect(hunts.verify(event.slug, claims[0].accountId, null, 'local', submitted)).rejects.toMatchObject({ status: 409 });
    const winner = claims[0].accountId;
    await expect(hunts.needsDiscordUsername(event.slug, winner)).resolves.toBe(true);
    await expect(hunts.submitDiscordUsername(event.slug, 'different-browser', { discordUsername: 'visitor' })).rejects.toMatchObject({ status: 404 });
    await expect(hunts.submitDiscordUsername(event.slug, winner, { discordUsername: 'invalid name' })).rejects.toMatchObject({ status: 400 });
    const completions = await Promise.allSettled(Array.from({ length: 2 }, () =>
      hunts.submitDiscordUsername(event.slug, winner, { discordUsername: ' @Example.User ' })));
    const completed = completions.filter((result) => result.status === 'fulfilled');
    expect(completed).toHaveLength(1);
    expect(completed[0].value).toMatchObject({ code: claims[0].code, ticketUrl });
    await expect(hunts.needsDiscordUsername(event.slug, winner)).resolves.toBe(false);
    expect((await hunts.listClaims(event.id))[0]).toMatchObject({ discordUsername: 'example.user' });
    const publicEvent = await hunts.publicEvent(event.slug);
    expect(publicEvent).toMatchObject({ status: 'CLOSED', completed: true });
    expect(JSON.stringify(publicEvent)).not.toMatch(/verificationHash|EXAMPLE-|ticketUrl|WOA-LF-/);
    expect((await hunts.list()).find(({ slug }) => slug === event.slug)).toMatchObject({ status: 'CLOSED', completed: true });
  });

  it('counts failures atomically, blocks IP abuse and releases the rolling lock', async () => {
    const event = await create();
    const wrong = { codes: ['A', 'B', 'C', 'D'] };
    const results = await Promise.all(Array.from({ length: 7 }, () => hunts.verify(event.slug, 'player', null, 'shared-ip', wrong)));
    expect(results.filter((result) => result.kind === 'incorrect')).toHaveLength(5);
    expect(results.filter((result) => result.kind === 'limited')).toHaveLength(2);
    for (let i = 0; i < 20; i += 1) await hunts.verify(event.slug, 'other-' + i, null, 'shared-ip', wrong);
    await expect(hunts.verify(event.slug, 'new-user', null, 'shared-ip', { codes })).resolves.toMatchObject({ kind: 'limited' });
    await db.huntFailure.updateMany({ where: { eventId: event.id }, data: { createdAt: new Date(Date.now() - 16 * 60_000) } });
    await expect(hunts.verify(event.slug, 'player', null, 'shared-ip', { codes })).resolves.toMatchObject({ kind: 'success' });
  });

  it('blocks closed and scheduled submissions and retains admin claim access after closing', async () => {
    const scheduled = await create('SCHEDULED', new Date(Date.now() + 2 * 24 * 60 * 60_000).toISOString());
    expect(scheduled.startsAt?.toISOString()).toMatch(/T00:00:00.000Z$/);
    await expect(hunts.verify(scheduled.slug, 'player', null, 'local', { codes })).rejects.toMatchObject({ status: 409 });
    const event = await create();
    await hunts.verify(event.slug, 'player', null, 'local', { codes });
    const closed = (await hunts.adminEvents()).find((item) => item.id === event.id)!;
    const { id, configured, updatedAt, deletedAt, ...fields } = closed;
    const close = () => hunts.saveEvent(actor, { ...fields, status: 'CLOSED', updatedAt: updatedAt.toISOString() }, id);
    await close();
    await expect(close()).rejects.toMatchObject({ status: 409 });
    const audit = await db.huntAudit.findMany({ where: { eventId: id }, select: { changes: true } });
    expect(JSON.stringify(audit)).not.toMatch(/EXAMPLE-|verificationHash/);
    await expect(hunts.verify(event.slug, 'other', null, 'local', { codes })).rejects.toMatchObject({ status: 409 });
    expect(await hunts.listClaims(event.id)).toHaveLength(1);
  });

  it('removes deleted events from public access while retaining claims, notes and audit history', async () => {
    const event = await create();
    await hunts.verify(event.slug, 'guest:deletion-test', null, 'local', { codes });
    const issued = await hunts.submitDiscordUsername(event.slug, 'guest:deletion-test', { discordUsername: 'example.user' });
    const [before] = await hunts.listClaims(event.id);
    const reviewed = await hunts.updateClaim(actor, before.id, {
      adminNotes: 'Keep this claim record', updatedAt: before.updatedAt.toISOString(),
    });
    const deleted = await hunts.deleteEvent(actor, event.id);
    expect(deleted.deletedAt).toBeInstanceOf(Date);
    await expect(hunts.deleteEvent(actor, event.id)).resolves.toEqual(deleted);
    expect((await hunts.list()).find((item) => item.slug === event.slug)).toBeUndefined();
    await expect(hunts.publicEvent(event.slug)).rejects.toMatchObject({ status: 404 });
    await expect(hunts.verify(event.slug, 'another-browser', null, 'local', { codes })).rejects.toMatchObject({ status: 404 });
    await expect(hunts.listClaims(event.id)).resolves.toEqual([reviewed]);
    await expect(hunts.findClaim(issued.code)).resolves.toMatchObject({ discordUsername: 'example.user', adminNotes: 'Keep this claim record' });
    expect((await hunts.adminEvents()).find((item) => item.id === event.id)?.deletedAt).toEqual(deleted.deletedAt);
    expect(await db.huntAudit.count({ where: { eventId: event.id, action: 'EVENT_DELETED' } })).toBe(1);
  });

  it('records rejection and approval, honors ticket order, and issues a reward once', async () => {
    const event = await create();
    await hunts.verify(event.slug, 'first-website', null, 'local', { codes });
    await hunts.submitDiscordUsername(event.slug, 'first-website', { discordUsername: 'example.user' });
    // Older chapters could have more than one verified claim.
    await db.huntClaim.create({ data: { eventId: event.id, accountId: 'first-ticket', code: 'WOA-LF-LEGACY23' } });
    const claims = await hunts.listClaims(event.id);
    const firstWebsite = claims.find((claim) => claim.accountId === 'first-website')!;
    const firstTicket = claims.find((claim) => claim.accountId === 'first-ticket')!;
    const now = Date.now();
    await db.huntClaim.updateMany({ where: { eventId: event.id }, data: { verifiedAt: new Date(now - 10_000) } });
    const review = (ticketReference: string, time: number) => ({
      ticketReference, ticketSubmittedAt: new Date(time).toISOString(), characterName: 'Wizard', tribeName: 'Council',
    });
    const rejected = await hunts.updateClaim(actor, firstTicket.id, {
      status: 'REJECTED', updatedAt: (await db.huntClaim.findUniqueOrThrow({ where: { id: firstTicket.id } })).updatedAt.toISOString(),
    });
    expect(rejected.status).toBe('REJECTED');
    const earlier = await hunts.updateClaim(actor, rejected.id, {
      ...review('ticket-a', now - 4000), status: 'APPROVED', updatedAt: rejected.updatedAt.toISOString(),
    });
    const later = await hunts.updateClaim(actor, firstWebsite.id, {
      ...review('ticket-b', now - 2000), status: 'APPROVED',
      updatedAt: (await db.huntClaim.findUniqueOrThrow({ where: { id: firstWebsite.id } })).updatedAt.toISOString(),
    });
    const issue = (claim: typeof earlier) => hunts.updateClaim(actor, claim.id, {
      status: 'REWARDED', updatedAt: claim.updatedAt.toISOString(),
    });
    await expect(issue(later)).rejects.toMatchObject({ status: 409 });
    const results = await Promise.allSettled([issue(earlier), issue(earlier)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    await expect(issue(later)).rejects.toMatchObject({ status: 409 });
    expect(await db.huntAudit.count({ where: { eventId: event.id } })).toBe(5);
  });
});

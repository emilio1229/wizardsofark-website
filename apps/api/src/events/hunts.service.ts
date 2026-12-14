import {
  BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import { HuntEvent, HuntStatus, Prisma } from '@prisma/client';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { claimInput, discordClaimInput, eventInput, parse, uuid, verificationInput } from './hunt-validation';

const discordTicketUrl = 'https://discord.com/channels/1428105944373526610/1436075078428135504';
const windowMs = 15 * 60_000;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function claimCode() {
  return 'WOA-LF-' + Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('');
}

export function availability(event: Pick<HuntEvent, 'status' | 'startsAt' | 'endsAt'>, now = new Date()): HuntStatus {
  if (['DRAFT', 'CLOSED', 'ARCHIVED'].includes(event.status)) return event.status;
  if (event.endsAt && event.endsAt <= now) return 'CLOSED';
  if (event.startsAt && event.startsAt > now) return 'SCHEDULED';
  if (event.status === 'SCHEDULED' && !event.startsAt) return 'SCHEDULED';
  return 'ACTIVE';
}

const counts = { _count: { select: { slots: true, claims: true } } } as const;
const include = {
  slots: { orderBy: { position: 'asc' } },
  claims: { select: { slotId: true, accountId: true, awaitingDiscordUsername: true } },
} as const;
type Loaded = Prisma.HuntEventGetPayload<{ include: typeof include }>;

function capacity(event: HuntEvent) {
  // Historical hashes covered one ordered set and closed on the first claim.
  return event.verificationHash ? 1 : event.maximumWinners;
}

function shouldClose(event: HuntEvent, count: number, codeCount: number) {
  return (count >= capacity(event) && (event.closeOnWinners || !!event.verificationHash)) ||
    (event.verificationMode === 'INDIVIDUAL' && event.closeOnCodes && count >= codeCount);
}

export function publicHunt(event: HuntEvent, codeCount = 0) {
  return {
    slug: event.slug, title: event.title, chapter: event.chapter, description: event.description,
    riddle: event.riddle, rules: event.rules, reward: event.reward, startsAt: event.startsAt,
    verificationMode: event.verificationMode, codeCount: event.verificationHash ? 4 : codeCount,
    legacy: Boolean(event.verificationHash), maximumClaimsPerPlayer: event.maximumClaimsPerPlayer,
    endsAt: event.endsAt, status: availability(event), maximumWinners: event.maximumWinners,
  };
}

function publishedState(event: HuntEvent & { _count: { slots: number; claims: number } }) {
  const details = publicHunt(event, event._count.slots);
  const completed = shouldClose(event, event._count.claims, event._count.slots);
  return {
    ...details, totalRewards: capacity(event), claimed: event._count.claims, completed,
    status: completed && details.status !== 'ARCHIVED' ? 'CLOSED' as const : details.status,
  };
}

function adminHunt(event: Loaded) {
  const claimed = new Set(event.claims.map((claim) => claim.slotId));
  return {
    ...publicHunt(event, event.slots.length), id: event.id,
    status: event.verificationHash && claimed.size && event.status !== 'ARCHIVED' ? 'CLOSED' as const : event.status,
    closeOnCodes: event.closeOnCodes, closeOnWinners: event.closeOnWinners,
    claimed: event.claims.length,
    slots: event.slots.map(({ id, hash }) => ({
      id, configured: !!hash, claimed: claimed.has(id) || (event.verificationMode === 'ALL' && claimed.size > 0),
    })),
    configured: !!event.verificationHash || (event.slots.length > 0 && event.slots.every((slot) => slot.hash)),
    updatedAt: event.updatedAt, deletedAt: event.deletedAt,
  };
}

function digest(value: string) {
  const key = process.env.HUNT_HMAC_KEY;
  if (!key || Buffer.byteLength(key) < 32) throw new ServiceUnavailableException('Event verification is unavailable');
  return createHmac('sha256', key).update(value).digest('hex');
}

function verificationHash(eventId: string, codes: string[]) {
  return digest(JSON.stringify(['hunt-codes', eventId, codes]));
}

function uniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

@Injectable()
export class HuntsService {
  constructor(private readonly db: PrismaService) {}

  async list() {
    const events = await this.db.huntEvent.findMany({
      where: { deletedAt: null, status: { not: 'DRAFT' } }, orderBy: { createdAt: 'desc' }, include: counts,
    });
    return events.map(publishedState);
  }

  async publicEvent(slug: string) {
    const event = await this.db.huntEvent.findUnique({ where: { slug }, include: counts });
    if (!event || event.deletedAt || event.status === 'DRAFT') throw new NotFoundException('Event unavailable');
    return publishedState(event);
  }

  // The same event lock serializes verification, configuration changes and reward issuance.
  private async lock(tx: Prisma.TransactionClient, key: { id: string } | { slug: string }) {
    const rows = 'id' in key
      ? await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "HuntEvent" WHERE id = ${key.id}::uuid FOR UPDATE`
      : await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "HuntEvent" WHERE slug = ${key.slug} FOR UPDATE`;
    if (!rows.length) throw new NotFoundException('Event unavailable');
    return tx.huntEvent.findUniqueOrThrow({ where: { id: rows[0].id }, include });
  }

  async verify(slug: string, accountId: string, accountUsername: string | null, ip: string, body: unknown) {
    const { codes } = parse(verificationInput, body);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        return await this.db.$transaction(async (tx) => {
          const event = await this.lock(tx, { slug });
          if (event.deletedAt) throw new NotFoundException('Event unavailable');
          const now = new Date();
          if (event.claims.length >= capacity(event)) throw new ConflictException('All rewards have been claimed.');
          if (availability(event, now) !== 'ACTIVE') throw new ConflictException('Event is not accepting submissions');
          const mine = event.claims.filter((claim) => claim.accountId === accountId);
          if (mine.length >= event.maximumClaimsPerPlayer) throw new ConflictException('You have reached your claim limit.');
          if (mine.some((claim) => claim.awaitingDiscordUsername)) {
            throw new ConflictException('Finish your previous claim before submitting again.');
          }

          const ipHash = digest(JSON.stringify(['hunt-ip', ip]));
          const cutoff = new Date(now.getTime() - windowMs);
          await tx.huntFailure.deleteMany({ where: { eventId: event.id, createdAt: { lte: cutoff } } });
          const [userFailures, ipFailures] = await Promise.all([
            tx.huntFailure.findMany({ where: { eventId: event.id, accountId }, orderBy: { createdAt: 'desc' }, take: 5 }),
            tx.huntFailure.findMany({ where: { eventId: event.id, ipHash }, orderBy: { createdAt: 'desc' }, take: 25 }),
          ]);
          const expires = Math.max(
            userFailures[4]?.createdAt.getTime() ?? -Infinity,
            ipFailures[24]?.createdAt.getTime() ?? -Infinity,
          ) + windowMs;
          if (expires > now.getTime()) {
            return { kind: 'limited' as const, seconds: Math.ceil((expires - now.getTime()) / 1000) };
          }

          const matches = (hash: string | null, actual: Buffer) => {
            if (!hash) return false;
            const expected = Buffer.from(hash, 'hex');
            return actual.length === expected.length && timingSafeEqual(actual, expected);
          };
          const individual = event.verificationMode === 'INDIVIDUAL';
          const submitted = (values: string[]) => Buffer.from(verificationHash(event.id, values), 'hex');
          const answer = individual && codes.length === 1 ? submitted(codes) : null;
          const slot = answer ? event.slots.find((item) => matches(item.hash, answer)) : undefined;
          const correct = event.verificationHash ? matches(event.verificationHash, submitted(codes))
            : individual ? !!slot : codes.length === event.slots.length &&
              event.slots.map((item, i) => matches(item.hash, submitted([codes[i]]))).every(Boolean);
          const claimed = slot && event.claims.some((claim) => claim.slotId === slot.id);
          if (!correct || claimed) {
            await tx.huntFailure.create({ data: { eventId: event.id, accountId, ipHash, createdAt: now } });
            return claimed ? { kind: 'claimed' as const } : { kind: 'incorrect' as const };
          }

          await tx.huntClaim.create({
            data: { eventId: event.id, accountId, accountUsername, slotId: slot?.id, code: claimCode(), verifiedAt: now, awaitingDiscordUsername: true },
          });
          if (shouldClose(event, event.claims.length + 1, event.slots.length)) {
            await tx.huntEvent.update({ where: { id: event.id }, data: { status: 'CLOSED' } });
          }
          return { kind: 'success' as const };
        });
      } catch (error) {
        if (!uniqueViolation(error)) throw error;
      }
    }
    throw new ServiceUnavailableException('Event verification is unavailable');
  }

  async needsDiscordUsername(slug: string, accountId: string) {
    return Boolean(await this.db.huntClaim.findFirst({
      where: { accountId, awaitingDiscordUsername: true, event: { slug } },
      select: { id: true },
    }));
  }

  async submitDiscordUsername(slug: string, accountId: string, body: unknown) {
    const { discordUsername } = parse(discordClaimInput, body);
    return this.db.$transaction(async (tx) => {
      const event = await this.lock(tx, { slug });
      if (event.deletedAt) throw new NotFoundException('Event unavailable');
      const claim = await tx.huntClaim.findFirst({
        where: { eventId: event.id, accountId, awaitingDiscordUsername: true },
        select: { id: true, awaitingDiscordUsername: true, code: true, verifiedAt: true },
      });
      if (!claim?.awaitingDiscordUsername) throw new NotFoundException('Claim unavailable');
      await tx.huntClaim.update({
        where: { id: claim.id },
        data: { discordUsername, awaitingDiscordUsername: false },
      });
      return { code: claim.code, verifiedAt: claim.verifiedAt, ticketUrl: discordTicketUrl };
    });
  }

  async adminEvents() {
    const events = await this.db.huntEvent.findMany({ orderBy: { createdAt: 'desc' }, include });
    return events.map(adminHunt);
  }

  async saveEvent(actorId: string, body: unknown, id?: string) {
    const { codes, updatedAt, ...fields } = parse(eventInput, body);
    if (fields.startsAt && fields.endsAt && fields.endsAt <= fields.startsAt) {
      throw new BadRequestException('End date must follow start date');
    }
    if (fields.slug === 'session') throw new BadRequestException('This event slug is reserved');
    if (fields.status === 'SCHEDULED' && !fields.startsAt) throw new BadRequestException('Scheduled events need a start date');
    try {
      return await this.db.$transaction(async (tx) => {
        const previous = id ? await this.lock(tx, { id: parse(uuid, id) }) : null;
        if (previous?.deletedAt) throw new NotFoundException('Event unavailable');
        if (previous && previous.updatedAt.getTime() !== updatedAt?.getTime()) {
          throw new ConflictException('Event changed. Reload it before saving.');
        }
        if (previous && previous.slug !== fields.slug) throw new BadRequestException('An existing event slug is permanent');
        const verificationMode = fields.verificationMode ?? previous?.verificationMode ?? 'ALL';
        const individual = verificationMode === 'INDIVIDUAL';
        const count = codes?.length ?? previous?.slots.length ?? 0;
        const maximumWinners = fields.maximumWinners ?? previous?.maximumWinners ?? (individual ? count : 1);
        const maximumClaimsPerPlayer = fields.maximumClaimsPerPlayer ?? previous?.maximumClaimsPerPlayer ?? 1;
        if (maximumWinners < 1 || maximumClaimsPerPlayer > maximumWinners ||
            (individual ? maximumWinners > count : maximumClaimsPerPlayer !== 1)) {
          throw new BadRequestException('Check the winner, player and code limits.');
        }
        const initial = previous ?? await tx.huntEvent.create({
          data: { ...fields, maximumWinners, status: 'DRAFT' }, include,
        });
        const { claims, slots } = initial;
        const legacy = !!initial.verificationHash && !codes;
        if (legacy && individual) throw new BadRequestException('Replace legacy codes together to change mode.');
        if (claims.length) {
          if (verificationMode !== initial.verificationMode || fields.status === 'DRAFT' ||
              availability({ ...initial, ...fields }) === 'SCHEDULED' ||
              (shouldClose(initial, claims.length, slots.length) && !['CLOSED', 'ARCHIVED'].includes(fields.status))) {
            throw new ConflictException('Preserve the verification mode and completed event status.');
          }
          const totals = new Map<string, number>();
          for (const { accountId } of claims) totals.set(accountId, (totals.get(accountId) ?? 0) + 1);
          if ((!legacy && maximumWinners < claims.length) || Math.max(...totals.values()) > maximumClaimsPerPlayer ||
              (legacy && maximumWinners < await tx.huntClaim.count({ where: { eventId: initial.id, status: 'REWARDED' } }))) {
            throw new ConflictException('Limits cannot exclude existing winners.');
          }
        }
        if (codes) {
          const retained = new Set<string>();
          const hashes = new Set<string>();
          const additions: Prisma.HuntCodeCreateManyInput[] = [];
          const positions: { id: string; position: number }[] = [];
          for (const [position, value] of codes.entries()) {
            const saved = typeof value === 'string' ? undefined : slots.find((slot) => slot.id === value.id);
            if (typeof value !== 'string' && (!saved || retained.has(value.id))) {
              throw new BadRequestException('Invalid saved code.');
            }
            const hash = typeof value === 'string' ? (value ? verificationHash(initial.id, [value]) : null) : saved!.hash;
            if (hash && hashes.has(hash)) throw new BadRequestException('Verification codes must be unique.');
            if (hash) hashes.add(hash);
            if (saved) {
              retained.add(saved.id);
              if (saved.position !== position) positions.push({ id: saved.id, position });
            } else additions.push({ eventId: initial.id, position, hash });
          }
          if (claims.length && (individual ? claims.some(({ slotId }) => !slotId || !retained.has(slotId))
            : initial.verificationHash || positions.length || additions.length || retained.size !== slots.length)) {
            throw new ConflictException('Claimed codes cannot be changed.');
          }
          await tx.huntCode.deleteMany({ where: { eventId: initial.id, id: { notIn: [...retained] } } });
          for (const { id, position } of positions) await tx.huntCode.update({ where: { id }, data: { position } });
          if (additions.length) await tx.huntCode.createMany({ data: additions });
        }
        const next = await tx.huntEvent.update({
          where: { id: initial.id }, include,
          data: { ...fields, maximumWinners, maximumClaimsPerPlayer, verificationMode,
            verificationHash: legacy ? initial.verificationHash : null },
        });
        if (fields.status !== 'DRAFT' && !adminHunt(next).configured && (codes || ['ACTIVE', 'SCHEDULED'].includes(fields.status))) {
          throw new BadRequestException('Fill every verification code before publishing.');
        }
        const event = claims.length && shouldClose(next, claims.length, next.slots.length) && ['ACTIVE', 'SCHEDULED'].includes(next.status)
          ? await tx.huntEvent.update({ where: { id: initial.id }, data: { status: 'CLOSED' }, include }) : next;
        await tx.huntAudit.create({
          data: {
            eventId: event.id, actorId, action: previous ? 'EVENT_UPDATED' : 'EVENT_CREATED',
            changes: JSON.parse(JSON.stringify({
              previous: previous ? adminHunt(previous) : null,
              current: adminHunt(event),
              codesChanged: Boolean(codes),
            })) as Prisma.InputJsonObject,
          },
        });
        return adminHunt(event);
      });
    } catch (error) {
      if (uniqueViolation(error)) throw new ConflictException('Event slug already exists');
      throw error;
    }
  }

  async deleteEvent(actorId: string, id: string) {
    return this.db.$transaction(async (tx) => {
      const event = await this.lock(tx, { id: parse(uuid, id) });
      if (event.deletedAt) return adminHunt(event);
      const deletedAt = new Date();
      const deleted = await tx.huntEvent.update({
        where: { id: event.id }, include, data: { deletedAt, status: 'ARCHIVED' },
      });
      await tx.huntAudit.create({
        data: { eventId: event.id, actorId, action: 'EVENT_DELETED', changes: { deletedAt: deletedAt.toISOString(), previousStatus: event.status } },
      });
      return adminHunt(deleted);
    });
  }

  listClaims(id: string) {
    return this.db.huntClaim.findMany({ where: { eventId: parse(uuid, id) }, orderBy: [{ verifiedAt: 'asc' }, { id: 'asc' }] });
  }

  async findClaim(code: string) {
    if (!/^WOA-LF-[A-HJ-NP-Z2-9]{8}$/.test(code)) throw new NotFoundException('Claim unavailable');
    const claim = await this.db.huntClaim.findUnique({ where: { code } });
    if (!claim) throw new NotFoundException('Claim unavailable');
    return claim;
  }

  async updateClaim(actorId: string, id: string, body: unknown) {
    const { updatedAt, ...fields } = parse(claimInput, body);
    const where = { id: parse(uuid, id) };
    const initial = await this.db.huntClaim.findUnique({ where });
    if (!initial) throw new NotFoundException('Claim unavailable');
    return this.db.$transaction(async (tx) => {
      const event = await this.lock(tx, { id: initial.eventId });
      const claim = await tx.huntClaim.findUniqueOrThrow({ where });
      if (claim.updatedAt.getTime() !== updatedAt.getTime()) throw new ConflictException('Claim changed. Reload it before saving.');
      if (claim.status === 'REWARDED' && !Object.keys(fields).every((key) => key === 'adminNotes')) {
        throw new ConflictException('Reward has already been issued');
      }
      const next = { ...claim, ...fields };
      const now = new Date();
      if (fields.ticketSubmittedAt && (fields.ticketSubmittedAt > now || fields.ticketSubmittedAt < claim.verifiedAt)) {
        throw new BadRequestException('Ticket time must be between verification and the current time');
      }
      if (['APPROVED', 'REWARDED'].includes(next.status) && claim.awaitingDiscordUsername) {
        throw new BadRequestException('The claimant must submit their Discord username before approval');
      }
      if (['APPROVED', 'REWARDED'].includes(next.status) &&
          (!next.ticketReference || !next.ticketSubmittedAt || !next.characterName || !next.tribeName)) {
        throw new BadRequestException('Record the complete Discord ticket before approval');
      }
      if (next.status === 'REWARDED' && claim.status !== 'REWARDED') {
        if (claim.status !== 'APPROVED') throw new ConflictException('Approve the claim before issuing a reward');
        if (next.ticketReference !== claim.ticketReference ||
            next.ticketSubmittedAt?.getTime() !== claim.ticketSubmittedAt?.getTime() ||
            next.characterName !== claim.characterName || next.tribeName !== claim.tribeName) {
          throw new ConflictException('Save and review ticket changes before issuing a reward');
        }
        const issued = await tx.huntClaim.count({ where: { eventId: event.id, status: 'REWARDED' } });
        if (issued >= event.maximumWinners) throw new ConflictException('All event rewards have been issued');
        const earlier = await tx.huntClaim.findFirst({
          where: { eventId: event.id, status: { in: ['PENDING_REVIEW', 'APPROVED'] }, ticketSubmittedAt: { lt: next.ticketSubmittedAt! } },
        });
        if (earlier) throw new ConflictException('An earlier Discord ticket is awaiting review or reward');
      }
      const changedStatus = next.status !== claim.status;
      const updated = await tx.huntClaim.update({
        where,
        data: {
          ...fields,
          ...(changedStatus && { reviewerId: actorId, reviewedAt: now }),
          ...(changedStatus && next.status === 'REWARDED' && { rewardedAt: now }),
        },
      });
      await tx.huntAudit.create({
        data: {
          eventId: event.id, claimId: claim.id, actorId, action: 'CLAIM_UPDATED',
          changes: {
            previousStatus: claim.status,
            previous: Object.fromEntries(Object.keys(fields).map((key) => {
              const value = claim[key as keyof typeof fields];
              return [key, value instanceof Date ? value.toISOString() : value];
            })),
            ...fields,
            ...(fields.ticketSubmittedAt !== undefined && { ticketSubmittedAt: fields.ticketSubmittedAt?.toISOString() ?? null }),
          } as Prisma.InputJsonObject,
        },
      });
      return updated;
    });
  }
}

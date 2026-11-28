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

export function publicHunt(event: HuntEvent) {
  return {
    slug: event.slug, title: event.title, chapter: event.chapter, description: event.description,
    riddle: event.riddle, rules: event.rules, reward: event.reward, startsAt: event.startsAt,
    endsAt: event.endsAt, status: availability(event), maximumWinners: event.maximumWinners,
  };
}

const firstClaim = { select: { id: true }, take: 1 } as const;

function publishedState(event: HuntEvent & { claims: { id: string }[] }) {
  const details = publicHunt(event);
  const completed = event.claims.length > 0;
  return { ...details, completed, status: completed && details.status !== 'ARCHIVED' ? 'CLOSED' as const : details.status };
}

function adminHunt(event: HuntEvent) {
  return {
    ...publicHunt(event), status: event.status, id: event.id,
    configured: Boolean(event.verificationHash), updatedAt: event.updatedAt, deletedAt: event.deletedAt,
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
      where: { deletedAt: null, status: { not: 'DRAFT' } }, orderBy: { createdAt: 'desc' }, include: { claims: firstClaim },
    });
    return events.map(publishedState);
  }

  async publicEvent(slug: string) {
    const event = await this.db.huntEvent.findUnique({ where: { slug }, include: { claims: firstClaim } });
    if (!event || event.deletedAt || event.status === 'DRAFT') throw new NotFoundException('Event unavailable');
    return publishedState(event);
  }

  // The same event lock serializes verification, configuration changes and reward issuance.
  private async lock(tx: Prisma.TransactionClient, key: { id: string } | { slug: string }) {
    const rows = 'id' in key
      ? await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "HuntEvent" WHERE id = ${key.id}::uuid FOR UPDATE`
      : await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "HuntEvent" WHERE slug = ${key.slug} FOR UPDATE`;
    if (!rows.length) throw new NotFoundException('Event unavailable');
    return tx.huntEvent.findUniqueOrThrow({ where: { id: rows[0].id } });
  }

  async verify(slug: string, accountId: string, accountUsername: string | null, ip: string, body: unknown) {
    const { codes } = parse(verificationInput, body);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        return await this.db.$transaction(async (tx) => {
          const event = await this.lock(tx, { slug });
          if (event.deletedAt) throw new NotFoundException('Event unavailable');
          const now = new Date();
          const priorClaim = await tx.huntClaim.findFirst({ where: { eventId: event.id }, select: { id: true } });
          if (priorClaim) throw new ConflictException('This event has already been completed');
          if (availability(event, now) !== 'ACTIVE') throw new ConflictException('Event is not accepting submissions');
          if (!event.verificationHash) throw new ServiceUnavailableException('Event verification is unavailable');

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

          const actual = Buffer.from(verificationHash(event.id, codes), 'hex');
          const expected = Buffer.from(event.verificationHash, 'hex');
          if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
            await tx.huntFailure.create({ data: { eventId: event.id, accountId, ipHash, createdAt: now } });
            return { kind: 'incorrect' as const };
          }

          await tx.huntClaim.create({
            data: { eventId: event.id, accountId, accountUsername, code: claimCode(), verifiedAt: now, awaitingDiscordUsername: true },
          });
          await tx.huntEvent.update({ where: { id: event.id }, data: { status: 'CLOSED' } });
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
      const claim = await tx.huntClaim.findUnique({
        where: { eventId_accountId: { eventId: event.id, accountId } },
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
    const events = await this.db.huntEvent.findMany({ orderBy: { createdAt: 'desc' }, include: { claims: firstClaim } });
    return events.map((event) => ({
      ...adminHunt(event),
      status: event.claims.length && event.status !== 'ARCHIVED' ? 'CLOSED' as const : event.status,
    }));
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
        const initial = previous ?? await tx.huntEvent.create({ data: { ...fields, status: 'DRAFT' } });
        const hash = codes ? verificationHash(initial.id, codes) : initial.verificationHash;
        if (['ACTIVE', 'SCHEDULED'].includes(fields.status) && !hash) {
          throw new BadRequestException('Configure verification codes first');
        }
        const existingClaim = previous && await tx.huntClaim.findFirst({
          where: { eventId: initial.id }, select: { id: true },
        });
        if (existingClaim && !['CLOSED', 'ARCHIVED'].includes(fields.status)) {
          throw new ConflictException('Completed events must stay closed or archived');
        }
        if (previous && fields.maximumWinners < await tx.huntClaim.count({ where: { eventId: initial.id, status: 'REWARDED' } })) {
          throw new ConflictException('Winner limit is below the number of rewards already issued');
        }
        const event = await tx.huntEvent.update({
          where: { id: initial.id },
          data: { ...fields, verificationHash: hash },
        });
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
        where: { id: event.id }, data: { deletedAt, status: 'ARCHIVED' },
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

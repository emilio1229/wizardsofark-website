import { BadRequestException } from '@nestjs/common';
import { HuntClaimStatus, HuntStatus } from '@prisma/client';
import { z } from 'zod';

const code = z.string().max(64).transform((value) => value.trim().toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9-]{1,32}$/));
export const sacredCodes = z.array(code).min(1).max(1000);
export const verificationInput = z.object({ codes: sacredCodes }).strict();
export const discordClaimInput = z.object({
  discordUsername: z.string().max(64)
    .transform((value) => value.trim().replace(/^@/, '').toLowerCase())
    .pipe(z.string().regex(/^[a-z0-9._]{2,32}$/)),
}).strict();
export const uuid = z.string().uuid();
const date = z.string().datetime({ offset: true }).transform((value) => new Date(value));
const eventDate = date.transform((value) => {
  value.setUTCHours(0, 0, 0, 0);
  return value;
});
const text = (max: number) => z.string().trim().min(1).max(max);

export const eventInput = z.object({
  slug: z.string().max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  title: text(120),
  chapter: text(160),
  description: text(5000),
  riddle: text(5000),
  rules: z.array(text(500)).min(1).max(30),
  reward: z.string().trim().max(1000),
  startsAt: eventDate.nullable(),
  endsAt: eventDate.nullable(),
  status: z.nativeEnum(HuntStatus),
  maximumWinners: z.number().int().min(1).max(1000).optional(),
  verificationMode: z.enum(['ALL', 'INDIVIDUAL']).optional(),
  maximumClaimsPerPlayer: z.number().int().min(1).max(1000).optional(),
  closeOnWinners: z.boolean().optional(),
  closeOnCodes: z.boolean().optional(),
  codes: z.array(z.union([code, z.object({ id: uuid }).strict(), z.literal('')])).min(1).max(1000).optional(),
  updatedAt: date.optional(),
}).strict();

export const claimInput = z.object({
  status: z.nativeEnum(HuntClaimStatus).optional(),
  ticketReference: text(300).nullable().optional(),
  ticketSubmittedAt: date.nullable().optional(),
  characterName: text(120).nullable().optional(),
  tribeName: text(120).nullable().optional(),
  adminNotes: z.string().trim().max(5000).nullable().optional(),
  updatedAt: date,
}).strict();

export function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException('Invalid event request');
  return result.data;
}

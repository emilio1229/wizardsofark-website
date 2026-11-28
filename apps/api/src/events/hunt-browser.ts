import { ServiceUnavailableException } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';

const cookie = 'woa_hunt_browser';
const maxAge = 365 * 24 * 60 * 60 * 1000;

function sign(id: string) {
  const key = process.env.HUNT_HMAC_KEY;
  if (!key || Buffer.byteLength(key) < 32) throw new ServiceUnavailableException('Event verification is unavailable');
  return createHmac('sha256', key).update('hunt-browser:' + id).digest('hex');
}

export function readHuntBrowser(req: Request) {
  const token = req.headers.cookie?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(cookie + '='))?.slice(cookie.length + 1);
  if (!token || !/^[0-9a-f]{64}\.[0-9a-f]{64}$/.test(token)) return;
  const [id, signature] = token.split('.');
  if (timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(sign(id), 'hex'))) return 'guest:' + id;
}

export function issueHuntBrowser(res: Response) {
  const id = randomBytes(32).toString('hex');
  res.cookie(cookie, id + '.' + sign(id), {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/v1/events', maxAge,
  });
}

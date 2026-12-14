import { ConfigService } from '@nestjs/config';
import { ForbiddenException } from '@nestjs/common';
import { HuntEvent } from '@prisma/client';
import type { Request, Response } from 'express';
import type { AuthService } from '../auth/auth.service';
import { HuntsController } from './hunts.controller';
import { parse, verificationInput } from './hunt-validation';
import { availability, claimCode, publicHunt, type HuntsService } from './hunts.service';

const now = new Date('2026-11-28T16:00:00Z');

describe('Hunt validation and public API', () => {
  it('normalizes whitespace and case and rejects malformed, missing or extra inputs', () => {
    expect(parse(verificationInput, { codes: [' first-a ', ' second-b', 'THIRD-C ', 'last-d'] }))
      .toEqual({ codes: ['FIRST-A', 'SECOND-B', 'THIRD-C', 'LAST-D'] });
    for (const input of [
      {}, { codes: [] }, { codes: ['A', 'B', 'C', ' '] },
      { codes: ['A', 'B', 'C', 'x'.repeat(33)] }, { codes: ['A', 'B', 'C', '<x>'] },
      { codes: ['A', 'B', 'C', 'D'], discordId: 'forged' },
    ]) expect(() => parse(verificationInput, input)).toThrow('Invalid event request');
  });

  it('resolves scheduled, active, closed and archived availability', () => {
    const previous = new Date('2026-11-27T16:00:00Z');
    const future = new Date('2026-11-29T16:00:00Z');
    expect(availability({ status: 'SCHEDULED', startsAt: future, endsAt: null }, now)).toBe('SCHEDULED');
    expect(availability({ status: 'SCHEDULED', startsAt: previous, endsAt: future }, now)).toBe('ACTIVE');
    expect(availability({ status: 'ACTIVE', startsAt: previous, endsAt: now }, now)).toBe('CLOSED');
    expect(availability({ status: 'ARCHIVED', startsAt: previous, endsAt: future }, now)).toBe('ARCHIVED');
  });

  it('allowlists event content and excludes verification configuration', () => {
    const event = {
      slug: 'sample', title: 'Sample', status: 'ACTIVE', startsAt: null, endsAt: null,
      verificationHash: 'server-only-marker', ticketUrl: 'private-channel-marker',
    } as HuntEvent;
    expect(publicHunt(event)).toMatchObject({ slug: 'sample', status: 'ACTIVE' });
    expect(JSON.stringify(publicHunt(event))).not.toMatch(/server-only-marker|private-channel-marker|verificationHash/);
  });

  it('generates distinct, unambiguous claim codes', () => {
    const codes = Array.from({ length: 500 }, claimCode);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.every((code) => /^WOA-LF-[A-HJ-NP-Z2-9]{8}$/.test(code))).toBe(true);
  });
});

describe('Hunt session and authorization', () => {
  const auth = { getUserFromSession: jest.fn() };
  const hunts = { publicEvent: jest.fn(), needsDiscordUsername: jest.fn(), verify: jest.fn(), adminEvents: jest.fn(), deleteEvent: jest.fn() };
  const controller = new HuntsController(
    hunts as unknown as HuntsService,
    auth as unknown as AuthService,
    new ConfigService({ frontendUrl: 'https://example.test' }),
  );
  const request = {
    headers: { cookie: '' },
    get: () => 'https://example.test',
    is: () => 'application/json',
    ip: '127.0.0.1',
  } as unknown as Request;
  const cookie = jest.fn();
  const response = { setHeader: jest.fn(), cookie } as unknown as Response;
  const originalKey = process.env.HUNT_HMAC_KEY;

  beforeEach(() => {
    jest.resetAllMocks();
    process.env.HUNT_HMAC_KEY = 'local-test-only-key-at-least-32-bytes';
    hunts.publicEvent.mockResolvedValue({ status: 'ACTIVE' });
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.HUNT_HMAC_KEY;
    else process.env.HUNT_HMAC_KEY = originalKey;
  });

  async function startBrowser() {
    await expect(controller.browser(request, response, 'test')).resolves.toEqual({ needsDiscordUsername: false });
    const [name, value, options] = cookie.mock.calls[0];
    expect(options).toMatchObject({ httpOnly: true, sameSite: 'lax' });
    return { ...request, headers: { cookie: name + '=' + value } } as Request;
  }

  it('rejects verification without an issued browser cookie', async () => {
    await expect(controller.verify(request, response, 'test', {})).rejects.toMatchObject({ status: 400 });
    expect(hunts.verify).not.toHaveBeenCalled();
  });

  it('requires a trusted origin before mutating', async () => {
    await expect(controller.verify({ ...request, get: () => 'https://other.test' } as unknown as Request, response, 'test', {}))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(auth.getUserFromSession).not.toHaveBeenCalled();
  });

  it('prepares a guest browser without returning a claim or requiring sign-in', async () => {
    const browser = await startBrowser();
    await expect(controller.browser(browser, response, 'test')).resolves.toEqual({ needsDiscordUsername: false });
    expect(auth.getUserFromSession).not.toHaveBeenCalled();
    expect(cookie).toHaveBeenCalledTimes(1);
    browser.headers.cookie = browser.headers.cookie!.replace(/.$/, (last) => last === 'a' ? 'b' : 'a');
    await expect(controller.verify(browser, response, 'test', {})).rejects.toMatchObject({ status: 400 });
  });

  it('rejects unauthorized administrators and requires an active session', async () => {
    auth.getUserFromSession.mockResolvedValue({ id: 'account-123', role: 'member', permissions: [] });
    await expect(controller.adminEvents(request)).rejects.toMatchObject({ status: 403 });
    expect(auth.getUserFromSession).toHaveBeenCalledWith(undefined);
    expect(hunts.adminEvents).not.toHaveBeenCalled();
  });

  it('blocks event deletion without event management access or a trusted origin', async () => {
    auth.getUserFromSession.mockResolvedValue({ id: 'account-123', role: 'member', permissions: [] });
    await expect(controller.deleteEvent(request, 'test')).rejects.toMatchObject({ status: 403 });
    await expect(controller.deleteEvent({ ...request, get: () => 'https://other.test' } as unknown as Request, 'test'))
      .rejects.toMatchObject({ status: 403 });
    expect(hunts.deleteEvent).not.toHaveBeenCalled();
  });

  it('responds with 429 and Retry-After and gives one generic error for wrong codes', async () => {
    const browser = await startBrowser();
    hunts.verify.mockResolvedValueOnce({ kind: 'limited', seconds: 300 }).mockResolvedValueOnce({ kind: 'incorrect' });
    await expect(controller.verify(browser, response, 'test', {})).rejects.toMatchObject({ status: 429 });
    expect(response.setHeader).toHaveBeenCalledWith('Retry-After', 300);
    await expect(controller.verify(browser, response, 'test', {})).rejects.toMatchObject({ status: 422, message: 'The seal remains unbroken.' });
  });
});

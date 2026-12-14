import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Header, HttpException, NotFoundException, Param, Patch, Post, Req, Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { AuthService, SESSION_COOKIE } from '../auth/auth.service';
import { issueHuntBrowser, readHuntBrowser } from './hunt-browser';
import { HuntsService } from './hunts.service';

@Controller()
export class HuntsController {
  constructor(
    private readonly hunts: HuntsService,
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  @Get('events')
  list() {
    return this.hunts.list();
  }

  @Get('events/:slug')
  event(@Param('slug') slug: string) {
    return this.hunts.publicEvent(slug);
  }

  @Get('events/:slug/browser')
  @Header('Cache-Control', 'private, no-store')
  async browser(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('slug') slug: string) {
    const event = await this.hunts.publicEvent(slug);
    const browser = readHuntBrowser(req);
    if (event.status === 'ACTIVE' && !browser) issueHuntBrowser(res);
    return {
      needsDiscordUsername: Boolean(browser && await this.hunts.needsDiscordUsername(slug, browser)),
    };
  }

  @Post('events/:slug/verify')
  @Header('Cache-Control', 'private, no-store')
  async verify(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('slug') slug: string, @Body() body: unknown) {
    this.requireOrigin(req);
    const browser = readHuntBrowser(req);
    if (!browser) throw new BadRequestException('Allow cookies and reload the event page before submitting');
    const result = await this.hunts.verify(slug, browser, null, req.ip ?? req.socket.remoteAddress ?? '', body);
    if (result.kind === 'limited') {
      res.setHeader('Retry-After', result.seconds);
      throw new HttpException('Try again later', 429);
    }
    if (result.kind === 'claimed') throw new HttpException('This code has already been claimed.', 409);
    if (result.kind === 'incorrect') throw new HttpException('The seal remains unbroken.', 422);
    return { needsDiscordUsername: true };
  }

  @Post('events/:slug/claim')
  @Header('Cache-Control', 'private, no-store')
  async submitDiscordUsername(@Req() req: Request, @Param('slug') slug: string, @Body() body: unknown) {
    this.requireOrigin(req);
    const browser = readHuntBrowser(req);
    if (!browser) throw new NotFoundException('Claim unavailable');
    return this.hunts.submitDiscordUsername(slug, browser, body);
  }

  @Get('admin/events')
  @Header('Cache-Control', 'private, no-store')
  async adminEvents(@Req() req: Request) {
    await this.admin(req);
    return this.hunts.adminEvents();
  }

  @Post('admin/events')
  async create(@Req() req: Request, @Body() body: unknown) {
    this.requireOrigin(req);
    return this.hunts.saveEvent((await this.admin(req)).id, body);
  }

  @Patch('admin/events/:id')
  async edit(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    this.requireOrigin(req);
    return this.hunts.saveEvent((await this.admin(req)).id, body, id);
  }

  @Delete('admin/events/:id')
  @Header('Cache-Control', 'private, no-store')
  async deleteEvent(@Req() req: Request, @Param('id') id: string) {
    this.requireOrigin(req, false);
    return this.hunts.deleteEvent((await this.admin(req)).id, id);
  }

  @Get('admin/events/:id/claims')
  @Header('Cache-Control', 'private, no-store')
  async claims(@Req() req: Request, @Param('id') id: string) {
    await this.admin(req);
    return this.hunts.listClaims(id);
  }

  @Get('admin/claims/:code')
  @Header('Cache-Control', 'private, no-store')
  async claim(@Req() req: Request, @Param('code') code: string) {
    await this.admin(req);
    return this.hunts.findClaim(code);
  }

  @Patch('admin/claims/:id')
  @Header('Cache-Control', 'private, no-store')
  async review(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    this.requireOrigin(req);
    return this.hunts.updateClaim((await this.admin(req)).id, id, body);
  }

  private requireOrigin(req: Request, requireJson = true) {
    const frontend = this.config.get<string>('frontendUrl', 'http://localhost:5173');
    if (req.get('origin') !== new URL(frontend).origin || (requireJson && !req.is('application/json'))) {
      throw new ForbiddenException('Request origin is not allowed');
    }
  }

  private async user(req: Request) {
    const cookie = req.headers.cookie?.split(';').map((part) => part.trim())
      .find((part) => part.startsWith(SESSION_COOKIE + '='))
      ?.slice(SESSION_COOKIE.length + 1);
    return this.auth.getUserFromSession(cookie);
  }

  private async admin(req: Request) {
    const user = await this.user(req);
    if (user.role !== 'admin' && !user.permissions.includes('events.manage')) throw new ForbiddenException();
    return user;
  }
}

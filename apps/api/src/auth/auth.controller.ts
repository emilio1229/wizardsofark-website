import { Body, Controller, Get, Header, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { TrustedOriginGuard } from './trusted-origin.guard';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { LoginDto } from './auth.dto';
import { AuthService, SESSION_COOKIE, SESSION_SECONDS } from './auth.service';

@Controller('auth')
@UseGuards(TrustedOriginGuard)
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Res({ passthrough: true }) res: Response, @Body() body: LoginDto) {
    const result = await this.auth.login(body.username, body.password);
    res.cookie(SESSION_COOKIE, result.token, { ...this.cookieOptions(), maxAge: SESSION_SECONDS * 1000 });
    return result.user;
  }

  @Get('me')
  @Header('Cache-Control', 'private, no-store')
  current(@Req() req: Request) {
    return this.auth.getUserFromSession(this.readSession(req));
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(this.readSession(req));
    res.clearCookie(SESSION_COOKIE, this.cookieOptions());
  }

  private readSession(req: Request) {
    return req.headers.cookie?.split(';').map((part) => part.trim())
      .find((part) => part.startsWith(SESSION_COOKIE + '='))?.slice(SESSION_COOKIE.length + 1);
  }

  private cookieOptions() {
    return { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/' };
  }
}

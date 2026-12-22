import { createHash, timingSafeEqual } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Inject, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { CONFIG, type Config } from './config.js';

const PUBLIC = 'xcos:public';
/** 不需要令牌的接口（只有健康检查） */
export const Public = () => SetMetadata(PUBLIC, true);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly reflector: Reflector,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const header = ctx.switchToHttp().getRequest<Request>().headers.authorization ?? '';
    const token = /^Bearer (\S{20,200})$/.exec(header)?.[1];
    const hash = createHash('sha256').update(token ?? '').digest();
    if (!token || !timingSafeEqual(hash, this.config.tokenHash)) {
      throw new UnauthorizedException({ code: 'bad_token', message: '连接码不对' });
    }
    return true;
  }
}

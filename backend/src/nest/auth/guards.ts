import { Inject, Injectable, type CanActivate, type ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { FastifyRequest } from "fastify";
import type { PrismaClient } from "../../generated/prisma/client.js";
import {
  ACCESS_MESSAGES,
  authenticateRequest,
  isAdmin,
  isEmailVerificationPending,
  isRtc2027Only,
  isTenantMissing,
} from "../../lib/auth/access-control.js";
import { HttpError } from "../../lib/http/http-error.js";
import { PRISMA } from "../tokens.js";

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;

function requestOf(context: ExecutionContext): FastifyRequest {
  return context.switchToHttp().getRequest<FastifyRequest>();
}

/** JWT de acesso válido + `tokenVersion` atual no banco; preenche `request.user`. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = requestOf(context);
    const result = await authenticateRequest(this.prisma, request);
    if ("error" in result) {
      throw new HttpError(HTTP_UNAUTHORIZED, result.error);
    }

    request.user = result.user;

    return true;
  }
}

/** Exige empresa cadastrada. Use depois do `JwtAuthGuard`. */
@Injectable()
export class TenantGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (isTenantMissing(requestOf(context).user)) {
      throw new HttpError(HTTP_FORBIDDEN, ACCESS_MESSAGES.tenantRequired);
    }

    return true;
  }
}

/** Exige e-mail confirmado (quando `REQUIRE_EMAIL_VERIFICATION` está ligado). */
@Injectable()
export class EmailVerifiedGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (isEmailVerificationPending(requestOf(context).user)) {
      throw new HttpError(HTTP_FORBIDDEN, ACCESS_MESSAGES.emailNotVerified);
    }

    return true;
  }
}

/** Exige papel ADMIN no tenant. */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (!isAdmin(requestOf(context).user)) {
      throw new HttpError(HTTP_FORBIDDEN, ACCESS_MESSAGES.adminRequired);
    }

    return true;
  }
}

/** Marca controller ou rota liberada para o login exclusivo `RTC_2027` (`@Rtc2027Scope()`). */
export const RTC_2027_SCOPE = "rtc2027Scope";

/**
 * O login `RTC_2027` só passa em rotas marcadas com `@Rtc2027Scope()`; os demais papéis passam
 * sempre. Use depois do `JwtAuthGuard`.
 */
@Injectable()
export class Rtc2027ScopeGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (!isRtc2027Only(requestOf(context).user)) return true;

    const allowed = this.reflector.getAllAndOverride<boolean>(RTC_2027_SCOPE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!allowed) throw new HttpError(HTTP_FORBIDDEN, ACCESS_MESSAGES.rtc2027Only);

    return true;
  }
}

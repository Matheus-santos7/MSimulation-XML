import { applyDecorators, SetMetadata, UseGuards, UseInterceptors } from "@nestjs/common";
import {
  AdminGuard,
  EmailVerifiedGuard,
  JwtAuthGuard,
  RTC_2027_SCOPE,
  Rtc2027ScopeGuard,
  TenantGuard,
} from "./auth/guards.js";
import { DbContextInterceptor } from "./db/db-context.interceptor.js";
import { RateLimit, RateLimitInterceptor } from "./http/rate-limit.interceptor.js";

/**
 * Controller de negócio: JWT, empresa e e-mail confirmados; limite compartilhado de
 * 300/min (contado depois dos guards); handler dentro da transação com RLS por padrão,
 * exceto quando a rota usa `@SkipDbContext()` (aí o handler abre o próprio `runWithDbContext`).
 */
export function ProtectedApi() {
  return applyDecorators(
    UseGuards(JwtAuthGuard, TenantGuard, EmailVerifiedGuard, Rtc2027ScopeGuard),
    RateLimit("protected-api"),
    UseInterceptors(RateLimitInterceptor, DbContextInterceptor),
  );
}

/** Só JWT, sem tenant nem transação (lookup de CNPJ/CEP no onboarding). */
export function AuthenticatedApi() {
  return UseGuards(JwtAuthGuard);
}

/** Rota restrita a ADMIN. Os guards de método rodam depois dos do controller. */
export function AdminOnly() {
  return UseGuards(AdminGuard);
}

/** Libera a rota para o login exclusivo `RTC_2027` (os outros papéis não são afetados). */
export function Rtc2027Scope() {
  return SetMetadata(RTC_2027_SCOPE, true);
}

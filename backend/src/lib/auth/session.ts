import { isEmailVerified } from "./config.js";
import type { Tenant } from "../../modules/org/tenant/tenant.types.js";
import type {
  AccessTokenPayload,
  AuthSessionResponse,
  TwoFactorPendingPayload,
  TwoFactorPendingResponse,
} from "./types/index.js";

export function buildAccessPayload(user: {
  id: string;
  tenantId: string | null;
  tokenVersion: number;
}): AccessTokenPayload {
  return {
    userId: user.id,
    tenantId: user.tenantId,
    tokenVersion: user.tokenVersion,
    typ: "access",
  };
}

export function buildTwoFactorPendingPayload(user: {
  id: string;
  tokenVersion: number;
}): TwoFactorPendingPayload {
  return {
    userId: user.id,
    tokenVersion: user.tokenVersion,
    typ: "2fa_pending",
  };
}

export function authSessionResponse(
  signAccess: (payload: AccessTokenPayload) => string,
  accessTtl: string,
  refreshToken: string,
  user: {
    id: string;
    email: string;
    name: string | null;
    tenantId: string | null;
    totpEnabledAt?: Date | null;
    role?: "ADMIN" | "MEMBER" | "RTC_2027";
    emailVerifiedAt?: Date | null;
  },
  tenant: Tenant | null,
  tokenVersion: number,
): AuthSessionResponse {
  const accessToken = signAccess(buildAccessPayload({ id: user.id, tenantId: user.tenantId, tokenVersion }));
  return {
    accessToken,
    refreshToken,
    expiresIn: accessTtl,
    userId: user.id,
    tenantId: user.tenantId,
    email: user.email,
    name: user.name ?? undefined,
    tenant,
    needsOnboarding: user.tenantId === null,
    twoFactorEnabled: user.totpEnabledAt != null,
    emailVerified: isEmailVerified(user.emailVerifiedAt),
    role: user.role,
  };
}

export function twoFactorPendingResponse(twoFactorToken: string, ttl: string): TwoFactorPendingResponse {
  return {
    requiresTwoFactor: true,
    twoFactorToken,
    expiresIn: ttl,
  };
}

import type { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { describe, expect, it } from "vitest";
import type { AuthenticatedUser } from "../../../lib/auth/access-control.js";
import { Rtc2027Scope } from "../../api-access.decorators.js";
import { Rtc2027ScopeGuard } from "../guards.js";

@Rtc2027Scope()
class Rtc2027Controller {
  list() {}
}

class NfeController {
  list() {}
}

function context(role: AuthenticatedUser["role"], controller: { prototype: { list: () => void } }) {
  const user = { userId: "u1", tenantId: "t1", role } as AuthenticatedUser;

  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
    getHandler: () => controller.prototype.list,
    getClass: () => controller,
  } as unknown as ExecutionContext;
}

describe("Rtc2027ScopeGuard", () => {
  const guard = new Rtc2027ScopeGuard(new Reflector());

  it("should let the RTC_2027 login into routes marked with @Rtc2027Scope()", () => {
    expect(guard.canActivate(context("RTC_2027", Rtc2027Controller))).toBe(true);
  });

  it("should block the RTC_2027 login everywhere else with 403", () => {
    expect(() => guard.canActivate(context("RTC_2027", NfeController))).toThrow(
      "Este login acessa somente a Conversão RTC 2027",
    );
  });

  it("should not restrict ADMIN and MEMBER", () => {
    expect(guard.canActivate(context("ADMIN", NfeController))).toBe(true);
    expect(guard.canActivate(context("MEMBER", NfeController))).toBe(true);
  });
});

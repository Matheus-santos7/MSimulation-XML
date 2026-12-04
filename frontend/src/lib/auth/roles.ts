export function isAdminRole(role?: string | null): boolean {
  return role === "ADMIN";
}

/** Login exclusivo da Conversão RTC 2027: só vê essa página e a conta. */
export function isRtc2027OnlyRole(role?: string | null): boolean {
  return role === "RTC_2027";
}

// shortcut: login exclusivo da conversão RTC 2027; remover em jan/2027.
export const RTC_2027_ONLY_HOME = "/conversao-rtc-2027";
const RTC_2027_ONLY_PATHS = [RTC_2027_ONLY_HOME, "/conta"];

export function isRtc2027OnlyPath(pathname: string): boolean {
  return RTC_2027_ONLY_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

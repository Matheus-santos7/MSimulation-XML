import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { isRtc2027OnlyPath, isRtc2027OnlyRole, RTC_2027_ONLY_HOME } from "@/lib/auth/roles";
import { PATHNAME_HEADER } from "@/lib/auth/cookie";
import { getAuthMe } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/** Diagnóstico do loop de navegação da Conversão RTC 2027: registra por que o layout redireciona. */
function redirectLogged(reason: string, to: string, pathHeader?: string | null): never {
  console.warn(`[app-layout] redirect reason=${reason} path=${pathHeader ?? "-"} to=${to}`);
  redirect(to);
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await getAuthMe();
  if (!me) {
    redirectLogged("no-session", "/login?session=expired");
  }
  if (!me.emailVerified) {
    redirectLogged("email-not-verified", "/login/verificar-email");
  }
  if (me.needsOnboarding || !me.tenant) {
    redirectLogged("needs-onboarding", "/onboarding/empresa");
  }
  const rtc2027Only = isRtc2027OnlyRole(me.role);
  const pathHeader = rtc2027Only ? (await headers()).get(PATHNAME_HEADER) : null;
  if (rtc2027Only && !isRtc2027OnlyPath(pathHeader ?? "/")) {
    redirectLogged("rtc-2027-only", RTC_2027_ONLY_HOME, pathHeader);
  }

  return (
    <AppShell tenant={me.tenant} userEmail={me.email} userName={me.name} rtc2027Only={rtc2027Only}>
      {children}
    </AppShell>
  );
}

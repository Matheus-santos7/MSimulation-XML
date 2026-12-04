import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { isRtc2027OnlyPath, isRtc2027OnlyRole, RTC_2027_ONLY_HOME } from "@/lib/auth/roles";
import { PATHNAME_HEADER } from "@/lib/auth/cookie";
import { getAuthMe } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await getAuthMe();
  if (!me) {
    redirect("/login?session=expired");
  }
  if (!me.emailVerified) {
    redirect("/login/verificar-email");
  }
  if (me.needsOnboarding || !me.tenant) {
    redirect("/onboarding/empresa");
  }
  const rtc2027Only = isRtc2027OnlyRole(me.role);
  if (rtc2027Only && !isRtc2027OnlyPath((await headers()).get(PATHNAME_HEADER) ?? "/")) {
    redirect(RTC_2027_ONLY_HOME);
  }

  return (
    <AppShell tenant={me.tenant} userEmail={me.email} userName={me.name} rtc2027Only={rtc2027Only}>
      {children}
    </AppShell>
  );
}

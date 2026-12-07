import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { isRtc2027OnlyRole } from "@/lib/auth/roles";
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

  // O login RTC 2027 é preso à página dele no AppShell (cliente): o layout não pode decidir por
  // caminho, porque o Next o reaproveita entre páginas e o redirect em cache virava loop.
  return (
    <AppShell
      tenant={me.tenant}
      userEmail={me.email}
      userName={me.name}
      rtc2027Only={isRtc2027OnlyRole(me.role)}
    >
      {children}
    </AppShell>
  );
}

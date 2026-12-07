"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect } from "react";
import {
  Building2,
  Package,
  ShoppingCart,
  FileText,
  Truck,
  Warehouse,
  PackageCheck,
  Scale,
  Bell,
  Sparkles,
  Settings2,
  Users,
  FileCog,
} from "lucide-react";
import { AccountMenu } from "@/components/account/account-menu";
import { BrandLogo } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { shellNavLinkClass, shellNavSectionLabelClass } from "@/lib/ui/shell-styles";
import { isRtc2027OnlyPath, RTC_2027_ONLY_HOME } from "@/lib/auth/roles";
import { cn } from "@/lib/utils";
import type { TenantDto } from "@/lib/fiscal-types";

/** Rotas que preenchem a área útil — scroll só dentro do conteúdo, nunca no browser. */
const PAGE_FILL_PATHS = new Set(["/", "/nfe"]);

const NAV_OPERACIONAL = [
  { href: "/empresas", label: "Empresas", icon: Building2 },
  { href: "/produtos", label: "Produtos", icon: Package },
  { href: "/operacoes", label: "Remessas", icon: PackageCheck },
  { href: "/pedidos", label: "Pedidos", icon: ShoppingCart },
  { href: "/nfe", label: "NF-e Emitidas", icon: FileText },
  { href: "/cte", label: "CT-e Transportes", icon: Truck },
  { href: "/eventos", label: "Eventos", icon: Bell },
  // shortcut: menu temporário da conversão RTC 2027; remover em jan/2027.
  { href: "/conversao-rtc-2027", label: "Conversão RTC 2027", icon: FileCog },
] as const;

const NAV_CONFIG = [
  { href: "/regras", label: "Regras Tributárias", icon: Scale },
  { href: "/unidades-logisticas", label: "Unidades ML", icon: Warehouse },
  { href: "/configuracoes-fiscais", label: "Config. fiscais", icon: Settings2 },
  { href: "/usuarios", label: "Usuários", icon: Users },
  { href: "/ia", label: "IA Insights", icon: Sparkles },
] as const;

function AppShellInner({
  tenant,
  userEmail,
  userName,
  rtc2027Only = false,
  children,
}: {
  tenant?: TenantDto;
  userEmail?: string;
  userName?: string;
  /** Login exclusivo da Conversão RTC 2027: o menu mostra só essa página. */
  rtc2027Only?: boolean;
  children: React.ReactNode;
}) {
  const path = usePathname() ?? "/";
  const router = useRouter();
  // Login RTC 2027 fora da página dele: volta para ela. Roda no cliente porque o layout do servidor
  // é reaproveitado entre navegações e não enxerga o caminho atual. O backend dá 403 do mesmo jeito.
  const blocked = rtc2027Only && !isRtc2027OnlyPath(path);
  useEffect(() => {
    if (blocked) router.replace(RTC_2027_ONLY_HOME);
  }, [blocked, router]);
  const isActive = (href: string) => path === href || (href !== "/" && path.startsWith(href));
  const isPageFill = PAGE_FILL_PATHS.has(path);

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground text-[15px]">
      <aside className="w-56 shrink-0 border-r border-sidebar-border flex flex-col bg-sidebar">
        <div className="px-3.5 py-3.5 border-b border-sidebar-border">
          {/* Login RTC 2027: o único destino é a própria página; pré-carregá-la só gera render lento. */}
          <BrandLogo
            variant="full"
            href={rtc2027Only ? RTC_2027_ONLY_HOME : "/"}
            prefetch={rtc2027Only ? false : undefined}
          />
        </div>

        {rtc2027Only ? (
          <nav className="flex-1 px-2.5 py-2.5 space-y-0.5 overflow-hidden">
            <Link href={RTC_2027_ONLY_HOME} prefetch={false} className={shellNavLinkClass(true)}>
              <FileCog className="size-4 shrink-0 opacity-80" />
              <span className="truncate">Conversão RTC 2027</span>
            </Link>
          </nav>
        ) : (
          <nav className="flex-1 px-2.5 py-2.5 space-y-0.5 overflow-hidden">
            <Link href="/" className={shellNavLinkClass(path === "/")}>
              <span className="size-1.5 rounded-full bg-success shrink-0" />
              <span className="font-medium">Dashboard</span>
            </Link>

            <div className={shellNavSectionLabelClass()}>Operacional</div>
            {NAV_OPERACIONAL.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href);
              return (
                <Link key={item.href} href={item.href} className={shellNavLinkClass(active)}>
                  <Icon className="size-4 shrink-0 opacity-80" />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}

            <div className={shellNavSectionLabelClass()}>Configuração</div>
            {NAV_CONFIG.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href);
              return (
                <Link key={item.href} href={item.href} className={shellNavLinkClass(active)}>
                  <Icon className="size-4 shrink-0 opacity-80" />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        )}
      </aside>

      <main className="flex-1 flex flex-col overflow-hidden min-w-0">
        <header className="h-14 shrink-0 border-b border-border flex items-center justify-between px-5 lg:px-6 bg-card/40 backdrop-blur-md">
          <div className="flex items-center gap-4 min-w-0">
            <span className="font-medium truncate max-w-[min(100%,360px)]">
              {tenant?.razaoSocial ?? "Empresa"}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle />
            <AccountMenu tenant={tenant} userEmail={userEmail} userName={userName} />
          </div>
        </header>

        <div
          className={cn(
            "flex flex-1 min-h-0 flex-col",
            isPageFill ? "overflow-hidden" : "overflow-y-auto",
          )}
        >
          {blocked ? null : children}
        </div>

        <footer className="h-9 shrink-0 border-t border-border bg-card/30 flex items-center justify-center px-4">
          <span className="text-[11px] font-mono text-muted-foreground">
            Simulação — sem validade SEFAZ
          </span>
        </footer>
      </main>
    </div>
  );
}

export function AppShell({
  tenant,
  userEmail,
  userName,
  rtc2027Only = false,
  children,
}: {
  tenant?: TenantDto;
  userEmail?: string;
  userName?: string;
  /** Login exclusivo da Conversão RTC 2027: o menu mostra só essa página. */
  rtc2027Only?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex h-dvh w-full items-center justify-center bg-background text-muted-foreground" />
      }
    >
      <AppShellInner
        tenant={tenant}
        userEmail={userEmail}
        userName={userName}
        rtc2027Only={rtc2027Only}
      >
        {children}
      </AppShellInner>
    </Suspense>
  );
}

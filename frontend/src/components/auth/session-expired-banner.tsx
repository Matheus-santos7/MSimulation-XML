"use client";

import { useSearchParams } from "next/navigation";

const NOTICES: Record<string, string> = {
  expired: "Sua sessão expirou. Entre novamente para continuar.",
  "cnpj-cadastrado":
    "Este CNPJ já está cadastrado. Acione o suporte para liberar o seu acesso à empresa.",
};

export function SessionExpiredBanner() {
  const params = useSearchParams();
  const notice =
    params.get("motivo") === "cnpj-cadastrado"
      ? NOTICES["cnpj-cadastrado"]
      : params.get("session") === "expired"
        ? NOTICES.expired
        : null;
  if (!notice) return null;

  return (
    <p
      className="rounded-md border border-amber-500/30 px-3 py-2 text-sm text-warning"
      role="status"
    >
      {notice}
    </p>
  );
}

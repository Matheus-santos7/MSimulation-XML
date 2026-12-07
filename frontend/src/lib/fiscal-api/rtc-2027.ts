import { authHeaders, buildApiUrl, getJson, readApiError } from "./client";
import { toUserFacingError } from "@/lib/user-facing-error";

export * from "./rtc-2027-shared";

export type Rtc2027ReportField = { campo: string; antes: string; depois: string };

export type Rtc2027DocumentDto = {
  id: string;
  tipo: "Remessa" | "CT-e Remessa" | "Retorno" | "Venda" | "CT-e Venda" | "Devolução";
  chave: string;
  fileName: string;
  campos: Rtc2027ReportField[];
  log: string[];
  avisos: string[];
};

export type Rtc2027ConversionDto = {
  id: string;
  createdAt: string;
  ntVersion: string;
  /** Nulo nos lotes enviados antes do campo existir. */
  clientName: string | null;
  documents: Rtc2027DocumentDto[];
};

export type Rtc2027UploadResult =
  | { ok: true; conversion: Rtc2027ConversionDto }
  | { ok: false; error: string; details: string[] };

export async function listRtc2027Conversions(): Promise<Rtc2027ConversionDto[]> {
  return getJson<Rtc2027ConversionDto[]>(buildApiUrl("/api/rtc-2027/conversions"));
}

/** Envia o lote; 400/410/422 voltam com a mensagem e a lista de motivos do backend. */
export async function uploadRtc2027Conversion(
  files: File[],
  clientName: string,
): Promise<Rtc2027UploadResult> {
  const body = new FormData();
  body.append("clientName", clientName);
  for (const file of files) body.append("files", file);

  const res = await fetch(buildApiUrl("/api/rtc-2027/conversions"), {
    method: "POST",
    headers: await authHeaders(),
    body,
    cache: "no-store",
  });
  if (res.ok) return { ok: true, conversion: (await res.json()) as Rtc2027ConversionDto };

  const payload = (await res.json().catch(() => ({}))) as { error?: unknown; details?: unknown };
  const details = Array.isArray(payload.details)
    ? payload.details.filter((d): d is string => typeof d === "string")
    : [];

  return {
    ok: false,
    error: toUserFacingError(typeof payload.error === "string" ? payload.error : undefined, {
      status: res.status,
    }),
    details,
  };
}

/** Apaga o cenário convertido (os documentos saem junto). */
export async function deleteRtc2027Conversion(id: string): Promise<void> {
  const res = await fetch(buildApiUrl(`/api/rtc-2027/conversions/${id}`), {
    method: "DELETE",
    headers: await authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(await readApiError(res));
}

import { authHeaders, buildApiUrl, getJson } from "./client";
import { toUserFacingError } from "@/lib/user-facing-error";

/** Conversão de XML de NF-e para o layout RTC 2027 (temporária, encerra em 01/01/2027). */
export const RTC_2027_DEADLINE = new Date("2027-01-01T00:00:00-03:00");
/** 4 NF-e obrigatórias + CT-e da Remessa e da Venda, opcionais. */
export const RTC_2027_MIN_BATCH_SIZE = 4;
export const RTC_2027_MAX_BATCH_SIZE = 6;
export const RTC_2027_MAX_FILE_BYTES = 500 * 1024;
/** Igual à coluna `client_name` (VarChar 120). */
export const RTC_2027_MAX_CLIENT_NAME = 120;

/** Upload aberto até a virada de 2027 (o backend recusa com 410 depois). */
export function isRtc2027UploadOpen(now: Date = new Date()): boolean {
  return now < RTC_2027_DEADLINE;
}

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

/** ZIP com os XMLs convertidos de todos os lotes do cliente. */
export function rtc2027ExportPath(clientName: string): string {
  return `/api/rtc-2027/conversions/export?client=${encodeURIComponent(clientName)}`;
}

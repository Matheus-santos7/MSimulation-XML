// Sem imports de servidor: Client Components importam este arquivo direto (não pelo index).

/** Conversão de XML de NF-e para o layout RTC 2027 (temporária, encerra em 01/01/2027). */
export const RTC_2027_DEADLINE = new Date("2027-01-01T00:00:00-03:00");
/** No mínimo as 4 NF-e; a cadeia pode repetir Remessa/Retorno e ter CT-e. */
export const RTC_2027_MIN_BATCH_SIZE = 4;
export const RTC_2027_MAX_BATCH_SIZE = 20;
export const RTC_2027_MAX_FILE_BYTES = 500 * 1024;
/** Igual à coluna `client_name` (VarChar 120). */
export const RTC_2027_MAX_CLIENT_NAME = 120;

/** Upload aberto até a virada de 2027 (o backend recusa com 410 depois). */
export function isRtc2027UploadOpen(now: Date = new Date()): boolean {
  return now < RTC_2027_DEADLINE;
}

/** ZIP com os XMLs convertidos do cliente; `ids` limita aos cenários escolhidos (sem ele, todos). */
export function rtc2027ExportPath(clientName: string, ids?: string[]): string {
  const base = `/api/rtc-2027/conversions/export?client=${encodeURIComponent(clientName)}`;

  return ids ? `${base}&ids=${ids.join(",")}` : base;
}

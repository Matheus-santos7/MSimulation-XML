import { z } from "zod";
import { MAX_CLIENT_NAME } from "../rtc-2027-conversion-upload.js";

/** Igual ao teto da listagem do repositório. */
const MAX_EXPORT_SCENARIOS = 100;

export const rtc2027ExportQuerySchema = z.object({
  client: z
    .string()
    .trim()
    .min(1, "Informe o cliente")
    .max(MAX_CLIENT_NAME, `Cliente com até ${MAX_CLIENT_NAME} caracteres`),
  /** Cenários (lotes) escolhidos, separados por vírgula. Sem o campo, baixa todos do cliente. */
  ids: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((id) => id.trim()) : undefined))
    .pipe(
      z
        .array(z.string().uuid("Cenário inválido"))
        .min(1, "Selecione ao menos um cenário")
        .max(MAX_EXPORT_SCENARIOS, `Selecione até ${MAX_EXPORT_SCENARIOS} cenários`)
        .optional(),
    ),
});

export type Rtc2027ExportQueryDTO = z.infer<typeof rtc2027ExportQuerySchema>;

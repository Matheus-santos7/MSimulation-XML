import { z } from "zod";
import { MAX_CLIENT_NAME } from "../rtc-2027-conversion-upload.js";

export const rtc2027ExportQuerySchema = z.object({
  client: z
    .string()
    .trim()
    .min(1, "Informe o cliente")
    .max(MAX_CLIENT_NAME, `Cliente com até ${MAX_CLIENT_NAME} caracteres`),
});

export type Rtc2027ExportQueryDTO = z.infer<typeof rtc2027ExportQuerySchema>;

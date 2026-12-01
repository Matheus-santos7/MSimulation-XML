import { z } from "zod";

/** `?version=original|converted` (padrão: convertido). */
export const rtc2027DocumentXmlQuerySchema = z.object({
  version: z.enum(["original", "converted"]).default("converted"),
});

export type Rtc2027DocumentXmlQueryDTO = z.infer<typeof rtc2027DocumentXmlQuerySchema>;

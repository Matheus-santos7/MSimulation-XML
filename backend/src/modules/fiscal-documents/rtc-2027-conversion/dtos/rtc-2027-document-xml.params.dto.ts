import { z } from "zod";

/** `GET /rtc-2027/conversions/:id/documents/:documentId/xml` */
export const rtc2027DocumentXmlParamsSchema = z.object({
  id: z.string().uuid(),
  documentId: z.string().uuid(),
});

export type Rtc2027DocumentXmlParamsDTO = z.infer<typeof rtc2027DocumentXmlParamsSchema>;

import { z } from "zod";

/** `DELETE /rtc-2027/conversions/:id` */
export const rtc2027ConversionIdParamsSchema = z.object({ id: z.string().uuid() });

export type Rtc2027ConversionIdParamsDTO = z.infer<typeof rtc2027ConversionIdParamsSchema>;

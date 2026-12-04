-- Nome do cliente do cenário RTC 2027 (a RLS da tabela já existe).
ALTER TABLE "rtc_2027_conversions" ADD COLUMN "client_name" VARCHAR(120);

CREATE INDEX "rtc_2027_conversions_tenant_id_client_name_idx" ON "rtc_2027_conversions"("tenant_id", "client_name");

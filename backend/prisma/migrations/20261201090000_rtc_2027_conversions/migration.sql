-- Conversão de XML de NF-e para o layout RTC 2027 (temporária, até 01/01/2027).
-- Lote (4 notas) + documentos com XML original/convertido; RLS por tenant nas duas tabelas.
-- CreateTable
CREATE TABLE "rtc_2027_conversions" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "nt_version" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rtc_2027_conversions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rtc_2027_conversion_documents" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "conversion_id" TEXT NOT NULL,
    "tipo" VARCHAR(20) NOT NULL,
    "chave" VARCHAR(44) NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "original_xml" TEXT NOT NULL,
    "converted_xml" TEXT NOT NULL,
    "report" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rtc_2027_conversion_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "rtc_2027_conversions_tenant_id_created_at_idx" ON "rtc_2027_conversions"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "rtc_2027_conversion_documents_tenant_id_idx" ON "rtc_2027_conversion_documents"("tenant_id");

-- CreateIndex
CREATE INDEX "rtc_2027_conversion_documents_conversion_id_idx" ON "rtc_2027_conversion_documents"("conversion_id");

-- AddForeignKey
ALTER TABLE "rtc_2027_conversions" ADD CONSTRAINT "rtc_2027_conversions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rtc_2027_conversion_documents" ADD CONSTRAINT "rtc_2027_conversion_documents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rtc_2027_conversion_documents" ADD CONSTRAINT "rtc_2027_conversion_documents_conversion_id_fkey" FOREIGN KEY ("conversion_id") REFERENCES "rtc_2027_conversions"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- RLS
ALTER TABLE "rtc_2027_conversions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rtc_2027_conversions" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "rtc_2027_conversions";
CREATE POLICY tenant_isolation ON "rtc_2027_conversions" FOR ALL
  USING (tenant_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));

ALTER TABLE "rtc_2027_conversion_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rtc_2027_conversion_documents" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "rtc_2027_conversion_documents";
CREATE POLICY tenant_isolation ON "rtc_2027_conversion_documents" FOR ALL
  USING (tenant_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));

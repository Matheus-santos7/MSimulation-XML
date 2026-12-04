import type { Metadata } from "next";
import { PageHeader } from "@/components/fiscal-ui";
import { Rtc2027Conversions } from "@/components/rtc-2027-conversions";
import { isRtc2027UploadOpen, listRtc2027Conversions } from "@/lib/fiscal-api";

export const metadata: Metadata = { title: "Conversão RTC 2027" };

// shortcut: página temporária da conversão RTC 2027; remover junto com o backend em jan/2027.
export default async function ConversaoRtc2027Page() {
  const conversions = await listRtc2027Conversions();

  return (
    <div className="space-y-6 p-6">
      <PageHeader
        className="mb-0"
        title="Conversão RTC 2027"
        subtitle="Cenários de NF-e e CT-e de cada cliente no layout da Reforma Tributária, para validar no SAP. Envio aberto até 31/12/2026"
      />
      <Rtc2027Conversions conversions={conversions} uploadOpen={isRtc2027UploadOpen()} />
    </div>
  );
}

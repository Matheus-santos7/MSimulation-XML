import type { Metadata } from "next";
import { PageHeader } from "@/components/fiscal-ui";
import { Rtc2027Conversions } from "@/components/rtc-2027-conversions";
import { isRtc2027UploadOpen, listRtc2027Conversions } from "@/lib/fiscal-api";
import { panelSurfaceClass } from "@/lib/ui/shell-styles";

export const metadata: Metadata = { title: "Conversão RTC 2027" };

// shortcut: página temporária da conversão RTC 2027; remover junto com o backend em jan/2027.
export default async function ConversaoRtc2027Page() {
  const conversions = await listRtc2027Conversions();

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Conversão RTC 2027"
        subtitle="Converte um lote de 4 XMLs de NF-e (Remessa, Retorno, Venda e Devolução) para o layout da Reforma Tributária. Disponível até 31/12/2026."
      />
      <section className={`${panelSurfaceClass()} flex flex-col`}>
        <Rtc2027Conversions conversions={conversions} uploadOpen={isRtc2027UploadOpen()} />
      </section>
    </div>
  );
}

"use server";

import { revalidatePath } from "next/cache";
import {
  RTC_2027_MAX_BATCH_SIZE,
  RTC_2027_MAX_CLIENT_NAME,
  RTC_2027_MIN_BATCH_SIZE,
  deleteRtc2027Conversion,
  RTC_2027_MAX_FILE_BYTES,
  uploadRtc2027Conversion,
} from "@/lib/fiscal-api";

export type Rtc2027UploadState = {
  error?: string;
  details?: string[];
  success?: boolean;
  /** Cliente do último envio: a tela abre a linha do tempo dele. */
  clientName?: string;
};

/** Pré-checagem só para dar resposta rápida; a barreira de segurança real fica no backend. */
export async function converterRtc2027Action(
  _prev: Rtc2027UploadState,
  formData: FormData,
): Promise<Rtc2027UploadState> {
  const clientName = String(formData.get("clientName") ?? "").trim();
  if (!clientName || clientName.length > RTC_2027_MAX_CLIENT_NAME) {
    return { error: `Informe o nome do cliente (até ${RTC_2027_MAX_CLIENT_NAME} caracteres)` };
  }
  const files = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length < RTC_2027_MIN_BATCH_SIZE || files.length > RTC_2027_MAX_BATCH_SIZE) {
    return {
      error:
        "Selecione de 4 a 6 XMLs: Remessa, Retorno, Venda e Devolução, mais o CT-e da Remessa e o da Venda, se houver",
    };
  }
  const invalid = files.filter(
    (f) => !f.name.toLowerCase().endsWith(".xml") || f.size > RTC_2027_MAX_FILE_BYTES,
  );
  if (invalid.length > 0) {
    return {
      error: "Envie apenas arquivos .xml de até 500 KB",
      details: invalid.map((f) => f.name),
    };
  }

  try {
    const result = await uploadRtc2027Conversion(files, clientName);
    if (!result.ok) return { error: result.error, details: result.details, clientName };
    revalidatePath("/conversao-rtc-2027");

    return { success: true, clientName };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Erro ao converter os XMLs" };
  }
}

/** Apaga um cenário convertido; devolve a mensagem de erro, se houver. */
export async function apagarCenarioRtc2027Action(id: string): Promise<{ error?: string }> {
  try {
    await deleteRtc2027Conversion(id);
    revalidatePath("/conversao-rtc-2027");

    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Não foi possível apagar o cenário" };
  }
}

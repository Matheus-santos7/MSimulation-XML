import type { DocumentType, ReportField } from "../rules/rtc-2027-converter.js";

export type Rtc2027ConversionDocumentResponseDTO = {
  id: string;
  tipo: DocumentType;
  chave: string;
  fileName: string;
  campos: ReportField[];
  log: string[];
  avisos: string[];
};

/**
 * Lote convertido, sem o XML: as NF-e da cadeia (Remessa e Retorno podem se repetir) e os CT-e na ordem
 * Remessa → CT-e Remessa → Retorno → Venda → CT-e Venda → Devolução.
 */
export type Rtc2027ConversionResponseDTO = {
  id: string;
  createdAt: string;
  ntVersion: string;
  /** Nulo nos lotes enviados antes do campo existir. */
  clientName: string | null;
  documents: Rtc2027ConversionDocumentResponseDTO[];
};

import type { NoteType, ReportField } from "../rules/rtc-2027-converter.js";

export type Rtc2027ConversionDocumentResponseDTO = {
  id: string;
  tipo: NoteType;
  chave: string;
  fileName: string;
  campos: ReportField[];
  log: string[];
  avisos: string[];
};

/** Lote convertido (4 notas na ordem Remessa → Retorno → Venda → Devolução), sem o XML. */
export type Rtc2027ConversionResponseDTO = {
  id: string;
  createdAt: string;
  ntVersion: string;
  documents: Rtc2027ConversionDocumentResponseDTO[];
};

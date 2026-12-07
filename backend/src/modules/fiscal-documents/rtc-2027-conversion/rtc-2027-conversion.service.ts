import { Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client.js";
import { runWithDbContext } from "../../../lib/db/tenant-rls.js";
import { HttpError } from "../../../lib/http/http-error.js";
import { PRISMA } from "../../../nest/tokens.js";
import type {
  Rtc2027ConversionDocumentResponseDTO,
  Rtc2027ConversionResponseDTO,
} from "./dtos/rtc-2027-conversion.response.dto.js";
import { Rtc2027ConversionRepository, type XmlVersion } from "./rtc-2027-conversion.repository.js";
import type { UploadedXml } from "./rtc-2027-conversion-upload.js";
import {
  convertRtc2027Batch,
  DOCUMENT_TYPES,
  Rtc2027BatchBlockedError,
  type DocumentType,
  type ReportField,
} from "./rules/rtc-2027-converter.js";
import { RTC_2027_CONVERSION_DEADLINE, RTC_2027_NT_VERSION } from "./rules/rtc-2027.constants.js";
import { guardNfeXml, UnsafeXmlError, type GuardedXml } from "./rules/xml-guard.js";
import { buildZip } from "./rules/zip.js";

const HTTP_BAD_REQUEST = 400;
const HTTP_GONE = 410;
const HTTP_UNPROCESSABLE_ENTITY = 422;

type DocumentRow = { id: string; tipo: string; chave: string; fileName: string; report: unknown };
type ConversionRow = {
  id: string;
  createdAt: Date;
  ntVersion: string;
  clientName: string | null;
  documents: DocumentRow[];
};
type StoredReport = { campos: ReportField[]; log: string[]; avisos: string[] };

/**
 * Conversão de lotes de NF-e (e CT-e opcionais) para o layout RTC 2027 (temporária, até 01/01/2027).
 * A rota de upload roda com `@SkipDbContext()`: a barreira de segurança e a conversão (CPU) ficam
 * fora da transação, que só abre para gravar.
 */
@Injectable()
export class Rtc2027ConversionService {
  constructor(
    @Inject(Rtc2027ConversionRepository) private readonly repository: Rtc2027ConversionRepository,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  /**
   * @throws {HttpError} 410 depois do prazo; 400 XML recusado pela barreira; 422 lote bloqueado
   */
  async convert(
    tenantId: string,
    userId: string,
    files: UploadedXml[],
    clientName: string,
  ): Promise<Rtc2027ConversionResponseDTO> {
    if (Date.now() >= RTC_2027_CONVERSION_DEADLINE.getTime()) {
      throw new HttpError(HTTP_GONE, "Conversão RTC 2027 encerrada em 01/01/2027");
    }

    const guarded = guardAll(files);
    const notes = convertBatch(guarded);
    const originals = new Map(files.map((f) => [f.fileName, f.bytes.toString("utf-8")]));

    const row = await runWithDbContext(this.prisma, { tenantId, userId }, () =>
      this.repository.insert({
        tenantId,
        createdBy: userId,
        ntVersion: RTC_2027_NT_VERSION,
        clientName,
        documents: notes.map((n) => ({ ...n, originalXml: originals.get(n.fileName) ?? "" })),
      }),
    );

    return toResponse(row);
  }

  async list(tenantId: string): Promise<Rtc2027ConversionResponseDTO[]> {
    return (await this.repository.list(tenantId)).map(toResponse);
  }

  /**
   * ZIP com os XMLs convertidos dos lotes do cliente: uma pasta por lote (data e hora), um arquivo
   * por documento. `null` quando o cliente não tem lote.
   */
  async exportClient(
    tenantId: string,
    clientName: string,
    ids?: string[],
  ): Promise<{ fileName: string; zip: Buffer } | null> {
    const rows = await this.repository.listClientConvertedXml(tenantId, clientName, ids);
    if (rows.length === 0) return null;

    const entries = rows.flatMap((row) => {
      const folder = `${lotLabel(row.createdAt)}_${row.id.slice(0, 8)}`;

      return row.documents.map((d) => ({
        name: `${folder}/${slug(d.tipo)}_${d.fileName}`,
        content: d.convertedXml,
      }));
    });

    return { fileName: `rtc2027-${slug(clientName) || "cliente"}.zip`, zip: buildZip(entries) };
  }

  remove(tenantId: string, id: string): Promise<boolean> {
    return this.repository.delete(tenantId, id);
  }

  documentXml(tenantId: string, conversionId: string, documentId: string, version: XmlVersion) {
    return this.repository.getDocumentXml(tenantId, conversionId, documentId, version);
  }
}

/** `2026-12-04_1430`, no horário de Brasília (o lote é identificado assim na tela). */
function lotLabel(date: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((x) => [x.type, x.value]),
  );

  return `${p.year}-${p.month}-${p.day}_${p.hour}${p.minute}`;
}

/** Nome seguro para arquivo e `Content-Disposition`: sem acento, só `[\w-]`. */
function slug(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/** Passa todos os arquivos pela barreira e junta os motivos, para o usuário corrigir de uma vez. */
function guardAll(files: UploadedXml[]): GuardedXml[] {
  const erros: string[] = [];
  const guarded: GuardedXml[] = [];
  for (const file of files) {
    try {
      guarded.push(guardNfeXml(file.fileName, file.bytes));
    } catch (err) {
      if (!(err instanceof UnsafeXmlError)) throw err;
      erros.push(err.message);
    }
  }
  if (erros.length > 0) {
    const error = "XML recusado — nenhuma alteração foi feita";
    throw new HttpError(HTTP_BAD_REQUEST, error, { error, details: erros });
  }

  return guarded;
}

function convertBatch(guarded: GuardedXml[]) {
  try {
    return convertRtc2027Batch(guarded, new Date());
  } catch (err) {
    if (!(err instanceof Rtc2027BatchBlockedError)) throw err;
    throw new HttpError(HTTP_UNPROCESSABLE_ENTITY, err.message, {
      error: err.message,
      details: err.details,
    });
  }
}

function toDocument(row: DocumentRow): Rtc2027ConversionDocumentResponseDTO {
  const report = row.report as StoredReport;

  return {
    id: row.id,
    tipo: row.tipo as DocumentType,
    chave: row.chave,
    fileName: row.fileName,
    campos: report.campos ?? [],
    log: report.log ?? [],
    avisos: report.avisos ?? [],
  };
}

function toResponse(row: ConversionRow): Rtc2027ConversionResponseDTO {
  const order = (tipo: string) => DOCUMENT_TYPES.indexOf(tipo as DocumentType);

  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    ntVersion: row.ntVersion,
    clientName: row.clientName,
    // shortcut: na mesma etapa (várias Remessas/Retornos) a ordem é pela série+nº da chave, que cresce na cadeia.
    documents: [...row.documents]
      .sort(
        (a, b) =>
          order(a.tipo) - order(b.tipo) ||
          a.chave.slice(22, 34).localeCompare(b.chave.slice(22, 34)),
      )
      .map(toDocument),
  };
}

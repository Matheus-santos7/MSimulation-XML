import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../../generated/prisma/client.js";
import { getDbClient } from "../../../lib/db/tenant-rls.js";
import type { ConvertedNote } from "./rules/rtc-2027-converter.js";

export type NewRtc2027Conversion = {
  tenantId: string;
  createdBy: string;
  ntVersion: string;
  clientName: string;
  documents: (ConvertedNote & { originalXml: string })[];
};

export type XmlVersion = "original" | "converted";

/** Colunas de lista: nunca o XML (pode ter centenas de KB por nota). */
const DOCUMENT_SUMMARY = {
  id: true,
  tipo: true,
  chave: true,
  fileName: true,
  report: true,
} as const;

const CONVERSION_SUMMARY = {
  id: true,
  createdAt: true,
  ntVersion: true,
  clientName: true,
  documents: { select: DOCUMENT_SUMMARY },
} as const;

const MAX_LIST = 100;

/** Lotes convertidos para o layout RTC 2027. Roda na transação com RLS (`getDbClient`). */
@Injectable()
export class Rtc2027ConversionRepository {
  private get db() {
    return getDbClient();
  }

  async insert(data: NewRtc2027Conversion) {
    return this.db.rtc2027Conversion.create({
      data: {
        tenantId: data.tenantId,
        createdBy: data.createdBy,
        ntVersion: data.ntVersion,
        clientName: data.clientName,
        documents: {
          create: data.documents.map((d) => ({
            tenantId: data.tenantId,
            tipo: d.tipo,
            chave: d.chave,
            fileName: d.fileName,
            originalXml: d.originalXml,
            convertedXml: d.convertedXml,
            report: { campos: d.campos, log: d.log, avisos: d.avisos } as Prisma.InputJsonObject,
          })),
        },
      },
      select: CONVERSION_SUMMARY,
    });
  }

  async list(tenantId: string) {
    return this.db.rtc2027Conversion.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      // shortcut: últimos 100 lotes sem paginação; a feature encerra em 01/01/2027 (~90 lotes por tenant).
      take: MAX_LIST,
      select: CONVERSION_SUMMARY,
    });
  }

  /** XMLs convertidos dos últimos lotes de um cliente, para o ZIP (lê o XML, ao contrário da lista). */
  async listClientConvertedXml(tenantId: string, clientName: string, ids?: string[]) {
    return this.db.rtc2027Conversion.findMany({
      where: { tenantId, clientName, ...(ids && { id: { in: ids } }) },
      orderBy: { createdAt: "asc" },
      take: MAX_LIST,
      select: {
        id: true,
        createdAt: true,
        documents: { select: { tipo: true, fileName: true, convertedXml: true } },
      },
    });
  }

  /** Apaga o cenário; os documentos saem junto (`onDelete: Cascade`). `false` se não existe. */
  async delete(tenantId: string, id: string): Promise<boolean> {
    const { count } = await this.db.rtc2027Conversion.deleteMany({ where: { id, tenantId } });

    return count > 0;
  }

  async getDocumentXml(
    tenantId: string,
    conversionId: string,
    documentId: string,
    version: XmlVersion,
  ): Promise<{ fileName: string; xml: string } | null> {
    const row = await this.db.rtc2027ConversionDocument.findFirst({
      where: { id: documentId, conversionId, tenantId },
      select: { fileName: true, originalXml: true, convertedXml: true },
    });
    if (!row) return null;

    return {
      fileName: row.fileName,
      xml: version === "original" ? row.originalXml : row.convertedXml,
    };
  }
}

import type { FastifyRequest } from "fastify";
import type { UploadFailure } from "../../../nest/http/upload-result.js";
import { MAX_XML_BYTES } from "./rules/xml-guard.js";

export const BATCH_SIZE = 4;
const HTTP_BAD_REQUEST = 400;
const MAX_FILE_NAME = 100;

export type UploadedXml = { fileName: string; bytes: Buffer };

const fail = (error: string): UploadFailure => ({ ok: false, status: HTTP_BAD_REQUEST, error });

/**
 * Nome seguro para guardar e devolver no `Content-Disposition`: sem caminho, só `[\w.-]`.
 * O arquivo nunca toca o disco; o nome é só rótulo.
 */
export function sanitizeXmlFileName(raw: string, index: number): string {
  const base = (raw.split(/[\\/]/).pop() ?? "")
    .replace(/[^\w.-]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, MAX_FILE_NAME);

  return base ? (/\.xml$/i.test(base) ? base : `${base}.xml`) : `nota-${index + 1}.xml`;
}

/**
 * Lê os 4 XMLs do multipart (`files`). Limite de arquivos e de bytes vale na própria leitura,
 * acima do limite global de 1 arquivo do app.
 */
export async function resolveRtc2027Upload(
  req: FastifyRequest,
): Promise<{ ok: true; files: UploadedXml[] } | UploadFailure> {
  const contentType = req.headers["content-type"] ?? "";
  if (!contentType.includes("multipart/form-data")) {
    return fail("Envie os XMLs como multipart/form-data (campo files)");
  }

  const files: UploadedXml[] = [];
  try {
    const parts = req.parts({
      // Só os 4 arquivos: sem campos de texto e sem partes extras lidas e descartadas.
      limits: { files: BATCH_SIZE, fileSize: MAX_XML_BYTES, parts: BATCH_SIZE, fields: 0 },
    });
    for await (const part of parts) {
      if (part.type !== "file") continue;
      if (part.fieldname !== "files") {
        await part.toBuffer();
        continue;
      }
      const name = sanitizeXmlFileName(part.filename ?? "", files.length);
      // Nome repetido ganha prefixo: o service casa o original com a nota convertida pelo nome.
      const unique = files.some((f) => f.fileName === name) ? `${files.length + 1}-${name}` : name;
      files.push({ fileName: unique, bytes: await part.toBuffer() });
    }
  } catch (err) {
    req.log.warn({ err }, "Upload de XML RTC 2027 recusado");

    return fail(`Envie exatamente ${BATCH_SIZE} XMLs de até 500 KB cada`);
  }

  if (files.length !== BATCH_SIZE) {
    return fail(`Envie exatamente ${BATCH_SIZE} XMLs (Remessa, Retorno, Venda e Devolução)`);
  }

  return { ok: true, files };
}

import type { FastifyRequest } from "fastify";
import type { UploadFailure } from "../../../nest/http/upload-result.js";
import { MAX_XML_BYTES } from "./rules/xml-guard.js";

/** No mínimo as 4 NF-e (Remessa, Retorno, Venda, Devolução); a cadeia pode repetir Remessa/Retorno e ter CT-e. */
export const MIN_BATCH_SIZE = 4;
export const MAX_BATCH_SIZE = 20;
const HTTP_BAD_REQUEST = 400;
const MAX_FILE_NAME = 100;
/** Nome do cliente dono do cenário (coluna `client_name`, VarChar 120). */
export const MAX_CLIENT_NAME = 120;
/** Campo de texto do multipart; teto em bytes cobre 120 caracteres UTF-8. */
const CLIENT_NAME_FIELD = "clientName";
const MAX_CLIENT_NAME_BYTES = MAX_CLIENT_NAME * 4;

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
 * Lê de 4 a 20 XMLs do multipart (`files`). Limite de arquivos e de bytes vale na própria leitura,
 * acima do limite global de 1 arquivo do app.
 */
export async function resolveRtc2027Upload(
  req: FastifyRequest,
): Promise<{ ok: true; files: UploadedXml[]; clientName: string } | UploadFailure> {
  const contentType = req.headers["content-type"] ?? "";
  if (!contentType.includes("multipart/form-data")) {
    return fail("Envie os XMLs como multipart/form-data (campo files)");
  }

  const files: UploadedXml[] = [];
  let clientName = "";
  try {
    const parts = req.parts({
      // Só os arquivos do lote e o nome do cliente: nenhuma parte extra é lida.
      limits: {
        files: MAX_BATCH_SIZE,
        fileSize: MAX_XML_BYTES,
        fields: 1,
        fieldSize: MAX_CLIENT_NAME_BYTES,
        parts: MAX_BATCH_SIZE + 1,
      },
    });
    for await (const part of parts) {
      if (part.type !== "file") {
        if (part.fieldname === CLIENT_NAME_FIELD) clientName = String(part.value ?? "").trim();
        continue;
      }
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

    return fail(`Envie de ${MIN_BATCH_SIZE} a ${MAX_BATCH_SIZE} XMLs de até 500 KB cada`);
  }

  if (files.length < MIN_BATCH_SIZE || files.length > MAX_BATCH_SIZE) {
    return fail(
      `Envie de ${MIN_BATCH_SIZE} a ${MAX_BATCH_SIZE} XMLs: a cadeia completa, com Remessa, Retorno, ` +
        "Venda e Devolução (e os CT-e, se houver)",
    );
  }

  if (!clientName || clientName.length > MAX_CLIENT_NAME) {
    return fail(`Informe o nome do cliente (até ${MAX_CLIENT_NAME} caracteres)`);
  }

  return { ok: true, files, clientName };
}

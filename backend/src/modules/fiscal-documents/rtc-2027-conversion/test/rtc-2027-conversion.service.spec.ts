import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, it, vi } from "vitest";
import type { PrismaClient } from "../../../../generated/prisma/client.js";
import { getDbRequestContext } from "../../../../lib/db/tenant-rls.js";
import { HttpError } from "../../../../lib/http/http-error.js";
import type {
  NewRtc2027Conversion,
  Rtc2027ConversionRepository,
} from "../rtc-2027-conversion.repository.js";
import { Rtc2027ConversionService } from "../rtc-2027-conversion.service.js";

const FILES = ["devolucao.xml", "venda.xml", "retorno.xml", "remessa.xml"];
const upload = () =>
  FILES.map((fileName) => ({
    fileName,
    bytes: readFileSync(new URL(`./fixtures/input/${fileName}`, import.meta.url)),
  }));

const fakePrisma = {
  $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({ $executeRaw: async () => 0, $executeRawUnsafe: async () => 0 }),
} as unknown as PrismaClient;

async function httpError(promise: Promise<unknown>): Promise<HttpError> {
  try {
    await promise;
  } catch (err) {
    assert.ok(err instanceof HttpError);

    return err;
  }
  assert.fail("esperava HttpError");
}

describe("Rtc2027ConversionService", () => {
  let insert: ReturnType<typeof vi.fn>;
  let listClientConvertedXml: ReturnType<typeof vi.fn>;
  let service: Rtc2027ConversionService;
  let saved: NewRtc2027Conversion | undefined;
  let tenantInContext: string | undefined;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00-03:00"));
    saved = undefined;
    insert = vi.fn(async (data: NewRtc2027Conversion) => {
      saved = data;
      tenantInContext = getDbRequestContext()?.tenantId;

      return {
        id: "conv-1",
        createdAt: new Date("2026-12-01T15:00:00Z"),
        ntVersion: data.ntVersion,
        clientName: data.clientName,
        // Ordem do banco não é garantida: o service ordena pela cadeia.
        documents: [...data.documents].reverse().map((d, i) => ({
          id: `doc-${i}`,
          tipo: d.tipo,
          chave: d.chave,
          fileName: d.fileName,
          report: { campos: d.campos, log: d.log, avisos: d.avisos },
        })),
      };
    });
    listClientConvertedXml = vi.fn(async () => []);
    service = new Rtc2027ConversionService(
      { insert, listClientConvertedXml } as unknown as Rtc2027ConversionRepository,
      fakePrisma,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("should convert, save original and converted XML in the tenant context and return the chain in order", async () => {
    const result = await service.convert("tenant-01", "user-01", upload(), "Cliente Ação");

    assert.equal(tenantInContext, "tenant-01");
    assert.equal(saved?.createdBy, "user-01");
    assert.equal(saved?.clientName, "Cliente Ação");
    assert.equal(result.clientName, "Cliente Ação");
    assert.deepEqual(
      result.documents.map((d) => d.tipo),
      ["Remessa", "Retorno", "Venda", "Devolução"],
    );
    const venda = saved!.documents.find((d) => d.tipo === "Venda")!;
    assert.equal(
      venda.originalXml,
      readFileSync(new URL("./fixtures/input/venda.xml", import.meta.url), "utf-8"),
    );
    // Redatada para "hoje" (relógio fixo): chave com AAMM 2612 e dhEmi do instante da conversão.
    assert.match(venda.chave, /^41261278242849000169550050000000071423282\d{3}$/);
    assert.match(venda.convertedXml, new RegExp(`Id="NFe${venda.chave}"`));
    assert.match(venda.convertedXml, /<dhEmi>2026-12-01T12:00:00-03:00<\/dhEmi>/);
    assert.equal(result.ntVersion, "NT 2025.002 v1.50 + NT 2026.008 v1.01");
  });

  it("should refuse uploads from 01/01/2027 with 410 without touching the database", async () => {
    vi.setSystemTime(new Date("2027-01-01T00:00:00-03:00"));

    const err = await httpError(service.convert("tenant-01", "user-01", upload(), "Cliente Ação"));

    assert.equal(err.status, 410);
    assert.equal(err.message, "Conversão RTC 2027 encerrada em 01/01/2027");
    assert.equal(insert.mock.calls.length, 0);
  });

  it("should list every unsafe file in a 400 and save nothing", async () => {
    const files = upload();
    files[0] = { fileName: "a.xml", bytes: Buffer.from("<!DOCTYPE x><x/>") };
    files[1] = { fileName: "b.xml", bytes: Buffer.from("<html/>") };

    const err = await httpError(service.convert("tenant-01", "user-01", files, "Cliente Ação"));

    assert.equal(err.status, 400);
    assert.deepEqual(err.body?.details, [
      "a.xml: declarações DOCTYPE/ENTITY não são permitidas",
      "b.xml: o arquivo não é uma NF-e nem um CT-e (raiz nfeProc/NFe ou cteProc/CTe no namespace oficial)",
    ]);
    assert.equal(insert.mock.calls.length, 0);
  });

  it("should block an inconsistent batch with 422 and save nothing", async () => {
    const files = upload().map((f) => ({ ...f, bytes: upload()[1].bytes }));

    const err = await httpError(service.convert("tenant-01", "user-01", files, "Cliente Ação"));

    assert.equal(err.status, 422);
    assert.ok((err.body?.details as string[]).includes("Nota de Remessa AUSENTE."));
    assert.equal(insert.mock.calls.length, 0);
  });

  it("should zip the converted XML of the client, one folder per batch", async () => {
    listClientConvertedXml.mockResolvedValue([
      {
        id: "8f2c1a77-0000-0000-0000-000000000000",
        createdAt: new Date("2026-12-01T15:00:00Z"),
        documents: [
          { tipo: "Venda", fileName: "venda.xml", convertedXml: "<venda/>" },
          { tipo: "CT-e Venda", fileName: "cte.xml", convertedXml: "<cte/>" },
        ],
      },
    ]);

    const result = await service.exportClient("tenant-01", "Cliente Ação", ["lote-1"]);

    assert.deepEqual(listClientConvertedXml.mock.calls[0], [
      "tenant-01",
      "Cliente Ação",
      ["lote-1"],
    ]);
    assert.equal(result?.fileName, "rtc2027-Cliente-Acao.zip");
    // Nomes ficam sem compressão no ZIP; 15:00Z é 12:00 em Brasília.
    assert.ok(result?.zip.includes("2026-12-01_1200_8f2c1a77/Venda_venda.xml"));
    assert.ok(result?.zip.includes("2026-12-01_1200_8f2c1a77/CT-e-Venda_cte.xml"));
  });

  it("should delete the scenario in the tenant and report whether it existed", async () => {
    const del = vi.fn(async (_tenant: string, id: string) => id === "lote-1");
    const svc = new Rtc2027ConversionService(
      { delete: del } as unknown as Rtc2027ConversionRepository,
      fakePrisma,
    );

    assert.equal(await svc.remove("tenant-01", "lote-1"), true);
    assert.equal(await svc.remove("tenant-01", "outro"), false);
    assert.deepEqual(del.mock.calls[0], ["tenant-01", "lote-1"]);
  });

  it("should return null when the client has no batch", async () => {
    assert.equal(await service.exportClient("tenant-01", "Ninguém"), null);
  });
});

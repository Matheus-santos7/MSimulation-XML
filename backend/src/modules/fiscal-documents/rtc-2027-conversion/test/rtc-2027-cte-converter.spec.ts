import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "vitest";
import {
  convertRtc2027Batch,
  Rtc2027BatchBlockedError,
  type ConvertedNote,
} from "../rules/rtc-2027-converter.js";
import { guardNfeXml, UnsafeXmlError } from "../rules/xml-guard.js";

/**
 * CT-e sintéticos gerados pelo emissor do sistema (`serializeCteXmlDocument`, layout 2026 com
 * IBS/CBS) para o frete da Remessa e da Venda dos fixtures de NF-e.
 */
const NFES = ["remessa.xml", "retorno.xml", "venda.xml", "devolucao.xml"];
const CTES = ["cte-remessa.xml", "cte-venda.xml"];

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/input/${name}`, import.meta.url), "utf-8");
}

function guarded(names: string[], edit: (name: string, xml: string) => string = (_, x) => x) {
  return names.map((name) =>
    guardNfeXml(name, new TextEncoder().encode(edit(name, fixture(name)))),
  );
}

function blockedDetails(fn: () => unknown): string[] {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof Rtc2027BatchBlockedError);

    return err.details;
  }
  assert.fail("esperava lote bloqueado");
}

function campos(note: ConvertedNote): Record<string, [string, string]> {
  return Object.fromEntries(note.campos.map((c) => [c.campo, [c.antes, c.depois]]));
}

const byTipo = (notes: ConvertedNote[], tipo: string) => notes.find((n) => n.tipo === tipo)!;

describe("convertRtc2027Batch com CT-e", () => {
  it("aceita o lote com 6 XMLs e devolve na ordem da cadeia", () => {
    const notes = convertRtc2027Batch(guarded([...CTES, ...NFES].reverse()));

    assert.deepEqual(
      notes.map((n) => n.tipo),
      ["Remessa", "CT-e Remessa", "Retorno", "Venda", "CT-e Venda", "Devolução"],
    );
  });

  it("aceita lote só com o CT-e da Venda", () => {
    const notes = convertRtc2027Batch(guarded([...NFES, "cte-venda.xml"]));

    assert.deepEqual(
      notes.map((n) => n.tipo),
      ["Remessa", "Retorno", "Venda", "CT-e Venda", "Devolução"],
    );
  });

  it("CT-e da Venda: base sem PIS/COFINS, IBS 0,05% + 0,05%, pCBS 8,8%, vTPrestLiq e vTotDFe", () => {
    const cte = byTipo(convertRtc2027Batch(guarded([...NFES, ...CTES])), "CT-e Venda");

    assert.deepEqual(campos(cte), {
      "vBC IBS/CBS": ["36.65", "40.39"],
      vTPrestLiq: ["(inexistente)", "40.39"],
      pIBSUF: ["0.10", "0.05"],
      pIBSMun: ["0.00", "0.05"],
      vIBS: ["0.04", "0.04"],
      pCBS: ["0.90", "8.8"],
      vCBS: ["0.33", "3.55"],
      vTotDFe: ["45.90", "49.49"],
    });
    assert.ok(cte.convertedXml.includes("<pCBS>8.80</pCBS>"));
    assert.ok(cte.convertedXml.includes("<vTotDFe>49.49</vTotDFe>"));
    // NT 2026.004: vTPrestLiq vem logo depois de vTPrest, antes de vRec.
    assert.match(cte.convertedXml, /<vTPrest>45\.90<\/vTPrest>\s*<vTPrestLiq>40\.39<\/vTPrestLiq>\s*<vRec>/);
    assert.ok(cte.convertedXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(cte.convertedXml.includes("<nProt>"), "protocolo preservado");
  });

  it("CT-e da Remessa: IBS dividido entre UF e Município sobre a base nova", () => {
    const cte = byTipo(convertRtc2027Batch(guarded([...NFES, ...CTES])), "CT-e Remessa");

    assert.deepEqual(campos(cte)["vBC IBS/CBS"], ["95.83", "105.60"]);
    assert.ok(cte.convertedXml.includes("<vIBSUF>0.05</vIBSUF>"));
    assert.ok(cte.convertedXml.includes("<vIBSMun>0.05</vIBSMun>"));
    assert.deepEqual(campos(cte).vCBS, ["0.86", "9.29"]);
    assert.deepEqual(campos(cte).vTotDFe, ["120.00", "129.39"]);
  });

  it("tira o DIFAL do frete (ICMSUFFim) da base", () => {
    const cte = byTipo(
      convertRtc2027Batch(
        guarded([...NFES, "cte-venda.xml"], (name, xml) =>
          name === "cte-venda.xml"
            ? xml.replace(
                "<vTotTrib>",
                "<ICMSUFFim><vICMSUFFim>2.39</vICMSUFFim><vFCPUFFim>1.00</vFCPUFFim></ICMSUFFim><vTotTrib>",
              )
            : xml,
        ),
      ),
      "CT-e Venda",
    );

    // 45.90 - 5.51 (ICMS) - 2.39 - 1.00 (DIFAL)
    assert.deepEqual(campos(cte)["vBC IBS/CBS"], ["36.65", "37.00"]);
  });

  it("bloqueia CT-e que não transporta a Remessa nem a Venda", () => {
    const details = blockedDetails(() =>
      convertRtc2027Batch(
        guarded([...NFES, "cte-venda.xml"], (name, xml) =>
          name === "cte-venda.xml"
            ? xml.replace(/<chave>\d{44}<\/chave>/, `<chave>${"9".repeat(44)}</chave>`)
            : xml,
        ),
      ),
    );

    assert.equal(details.length, 1);
    assert.ok(details[0].startsWith("Vínculo quebrado: CT-e cte-venda.xml"));
  });

  it("bloqueia dois CT-e para a mesma Venda", () => {
    const xmls = guarded([...NFES, "cte-venda.xml"]);
    const details = blockedDetails(() => convertRtc2027Batch([...xmls, xmls[4]]));

    assert.deepEqual(details, ["Mais de um CT-e Venda: cte-venda.xml, cte-venda.xml."]);
  });

  it("bloqueia CT-e sem o grupo IBSCBS", () => {
    const details = blockedDetails(() =>
      convertRtc2027Batch(
        guarded([...NFES, "cte-venda.xml"], (name, xml) =>
          name === "cte-venda.xml" ? xml.replace(/<IBSCBS>[\s\S]*<\/IBSCBS>/, "") : xml,
        ),
      ),
    );

    assert.ok(details.includes("cte-venda.xml: <imp/IBSCBS/gIBSCBS/vBC> não encontrado."));
  });

  it("CT-e não conta como NF-e: lote só com CT-e continua bloqueado", () => {
    const details = blockedDetails(() => convertRtc2027Batch(guarded(CTES)));

    assert.ok(details.includes("O lote deve ter exatamente 4 NF-e, mas tem 0."));
  });
});

describe("guardNfeXml com CT-e", () => {
  const rejects = (xml: string, motivo: RegExp) =>
    assert.throws(
      () => guardNfeXml("cte.xml", new TextEncoder().encode(xml)),
      (err: unknown) => err instanceof UnsafeXmlError && motivo.test(err.message),
    );

  it("recusa XXE em CT-e", () => {
    rejects(
      fixture("cte-venda.xml").replace(
        "<cteProc",
        '<!DOCTYPE x [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><cteProc',
      ),
      /DOCTYPE\/ENTITY/,
    );
  });

  it("recusa CT-e sem chave de 44 dígitos", () => {
    rejects(fixture("cte-venda.xml").replace(/Id="CTe\d{44}"/, 'Id="CTe1"'), /<infCte> sem Id/);
  });

  it("recusa cteProc fora do namespace do CT-e", () => {
    rejects(
      fixture("cte-venda.xml").replace(
        'xmlns="http://www.portalfiscal.inf.br/cte"',
        'xmlns="http://evil"',
      ),
      /não é uma NF-e nem um CT-e/,
    );
  });
});

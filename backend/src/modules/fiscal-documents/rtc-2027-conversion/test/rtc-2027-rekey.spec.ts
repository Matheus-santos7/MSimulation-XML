import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "vitest";
import { convertRtc2027Batch, type ConvertedNote } from "../rules/rtc-2027-converter.js";
import { buildChaveNFe } from "../../nfe/rules/nfe-chave.js";
import { chaveDigit, issuedAt, rekeyChave } from "../rules/rtc-2027-rekey.js";
import { guardNfeXml } from "../rules/xml-guard.js";

const FILES = [
  "remessa.xml",
  "retorno.xml",
  "venda.xml",
  "devolucao.xml",
  "cte-remessa.xml",
  "cte-venda.xml",
];
/** 07/12/2026 15:30:45 em Brasília (UTC-3). */
const NOW = new Date("2026-12-07T18:30:45Z");

function convertWith(edit: (name: string, xml: string) => string): ConvertedNote[] {
  const files = FILES.map((name) =>
    guardNfeXml(
      name,
      new TextEncoder().encode(
        edit(name, readFileSync(new URL(`./fixtures/input/${name}`, import.meta.url), "utf-8")),
      ),
    ),
  );

  return convertRtc2027Batch(files, NOW);
}

const convert = () => convertWith((_, xml) => xml);

const byFile = (notes: ConvertedNote[], name: string) => notes.find((n) => n.fileName === name)!;
const values = (xml: string, tag: string) =>
  [...xml.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, "g"))].map((m) => m[1]);

describe("chave de acesso", () => {
  it("calcula o mesmo DV que o emissor do sistema (módulo 11)", () => {
    for (const numero of [1, 7, 4321]) {
      const chave = buildChaveNFe({ uf: "PR", cnpj: "78242849000169", serie: 5, numero, cNF: 42 });

      assert.equal(chaveDigit(chave.slice(0, 43)), chave[43]);
    }
  });

  it("troca o AAMM e refaz o DV", () => {
    const novo = rekeyChave("41260678242849000169550050000000071423282896", "2612");

    assert.equal(novo.slice(0, 6), "412612");
    assert.equal(novo.slice(6, 43), "41260678242849000169550050000000071423282896".slice(6, 43));
    assert.equal(novo.length, 44);
    assert.equal(novo[43], chaveDigit(novo.slice(0, 43)));
  });

  it("usa a data de Brasília, mesmo perto da virada em UTC", () => {
    assert.deepEqual(issuedAt(new Date("2027-01-01T02:30:00Z")), {
      timestamp: "2026-12-31T23:30:00-03:00",
      aamm: "2612",
    });
  });
});

describe("redatar a cadeia", () => {
  const notes = convert();
  const chaveDe = (name: string) => byFile(notes, name).chave;

  it("coloca o mês/ano de hoje na chave de todos os documentos, com DV válido", () => {
    for (const note of notes) {
      assert.equal(note.chave.slice(2, 6), "2612", note.fileName);
      assert.equal(note.chave[43], chaveDigit(note.chave.slice(0, 43)), note.fileName);
    }
  });

  it("usa a chave nova no Id, na assinatura, no protocolo e no cDV", () => {
    const venda = byFile(notes, "venda.xml");

    assert.match(venda.convertedXml, new RegExp(`Id="NFe${venda.chave}"`));
    assert.match(venda.convertedXml, new RegExp(`URI="#NFe${venda.chave}"`));
    assert.deepEqual(values(venda.convertedXml, "chNFe"), [venda.chave]);
    assert.deepEqual(values(venda.convertedXml, "cDV"), [venda.chave[43]]);
    const cte = byFile(notes, "cte-venda.xml");
    assert.match(cte.convertedXml, new RegExp(`Id="CTe${cte.chave}"`));
    assert.deepEqual(values(cte.convertedXml, "chCTe"), [cte.chave]);
  });

  it("propaga a chave pelos vínculos: Retorno → Remessa → Venda → Devolução e CT-e", () => {
    assert.deepEqual(values(byFile(notes, "retorno.xml").convertedXml, "refNFe"), [
      chaveDe("remessa.xml"),
    ]);
    assert.deepEqual(values(byFile(notes, "venda.xml").convertedXml, "refNFe"), [
      chaveDe("retorno.xml"),
    ]);
    assert.deepEqual(values(byFile(notes, "devolucao.xml").convertedXml, "chaveAcesso"), [
      chaveDe("venda.xml"),
    ]);
    assert.deepEqual(values(byFile(notes, "cte-remessa.xml").convertedXml, "chave"), [
      chaveDe("remessa.xml"),
    ]);
    assert.deepEqual(values(byFile(notes, "cte-venda.xml").convertedXml, "chave"), [
      chaveDe("venda.xml"),
    ]);
  });

  it("refaz também a chave referenciada de nota fora do lote (ex.: Remessas extras do Retorno ML)", () => {
    const fora = "41260578242849000169550050000000021000000018";
    const notas = convertWith((name, xml) =>
      name === "retorno.xml"
        ? xml.replace(/(<NFref>[\s\S]*?<\/NFref>)/, `$1<NFref><refNFe>${fora}</refNFe></NFref>`)
        : xml,
    );
    const retorno = byFile(notas, "retorno.xml");

    assert.equal(chaveDigit(fora.slice(0, 43)), fora[43]);
    assert.deepEqual(values(retorno.convertedXml, "refNFe"), [
      byFile(notas, "remessa.xml").chave,
      rekeyChave(fora, "2612"),
    ]);
    assert.ok(retorno.log.some((l) => l.includes("fora do lote")));
  });

  it("troca a data 'emitida em' do texto pela data da conversão", () => {
    const devolucao = byFile(notes, "devolucao.xml").convertedXml;

    assert.match(devolucao, /emitida em 07\/12\/2026/);
    assert.doesNotMatch(devolucao, /emitida em 13\/06\/2026/);
  });

  it("troca dhEmi, dhSaiEnt e dhRecbto pelo instante da conversão", () => {
    for (const note of notes) {
      for (const tag of ["dhEmi", "dhSaiEnt", "dhRecbto"]) {
        for (const v of values(note.convertedXml, tag)) {
          assert.equal(v, "2026-12-07T15:30:45-03:00", `${note.fileName} ${tag}`);
        }
      }
    }
  });

  it("registra a chave e a data antes/depois no relatório", () => {
    const campos = byFile(notes, "remessa.xml").campos;

    assert.deepEqual(campos.find((c) => c.campo === "dhEmi")?.depois, "2026-12-07T15:30:45-03:00");
    assert.match(campos.find((c) => c.campo === "chave de acesso")!.antes, /^\d{44}$/);
  });
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "vitest";
import {
  convertRtc2027Batch,
  Rtc2027BatchBlockedError,
  type ConvertedNote,
} from "../rules/rtc-2027-converter.js";
import { guardNfeXml } from "../rules/xml-guard.js";

/**
 * Golden: `fixtures/expected` nasceu da saída do `manipulador.py` (lxml) para `fixtures/input`, uma
 * cadeia montada a partir dos fixtures do nfe-xml (sem dado de cliente), com PIS/COFINS valorados,
 * gDif no IBS UF e gRed na CBS. Única divergência intencional do script: o IBS de 2027 dividido
 * em 0,05% UF + 0,05% Município (o script mantinha a alíquota de 2026). Outras divergências intencionais: a natOp da Devolução fica como veio e, com tPag 90 (sem pagamento),
 * o vPag fica 0.00. Fora isso, a saída é byte a byte igual.
 */
const FILES = ["remessa.xml", "retorno.xml", "venda.xml", "devolucao.xml"];

function fixture(dir: "input" | "expected", name: string): string {
  return readFileSync(new URL(`./fixtures/${dir}/${name}`, import.meta.url), "utf-8");
}

function guarded(names = FILES, edit: (name: string, xml: string) => string = (_, xml) => xml) {
  return names.map((name) =>
    guardNfeXml(name, new TextEncoder().encode(edit(name, fixture("input", name)))),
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

function byTipo(notes: ConvertedNote[], tipo: ConvertedNote["tipo"]): ConvertedNote {
  return notes.find((n) => n.tipo === tipo)!;
}

describe("convertRtc2027Batch", () => {
  it("gera os mesmos XMLs que o manipulador Python", () => {
    const notes = convertRtc2027Batch(guarded());

    for (const note of notes) {
      assert.equal(note.convertedXml, fixture("expected", note.fileName), note.fileName);
    }
  });

  it("classifica as 4 notas na ordem da cadeia, mesmo enviadas fora de ordem", () => {
    const notes = convertRtc2027Batch(guarded([...FILES].reverse()));

    assert.deepEqual(
      notes.map((n) => [n.tipo, n.fileName]),
      [
        ["Remessa", "remessa.xml"],
        ["Retorno", "retorno.xml"],
        ["Venda", "venda.xml"],
        ["Devolução", "devolucao.xml"],
      ],
    );
  });

  it("classifica remessa 6905 e retorno simbólico 2907 de depósito (Full)", () => {
    const notes = convertRtc2027Batch(
      guarded(FILES, (name, xml) =>
        name === "remessa.xml"
          ? xml.replaceAll("<CFOP>6949</CFOP>", "<CFOP>6905</CFOP>")
          : name === "retorno.xml"
            ? xml.replaceAll("<CFOP>2949</CFOP>", "<CFOP>2907</CFOP>")
            : xml,
      ),
    );

    assert.deepEqual(
      notes.map((n) => n.tipo),
      ["Remessa", "Retorno", "Venda", "Devolução"],
    );
  });

  it("relatório da venda: PIS/COFINS devolvidos à base, IBS 2027, gDif, gRed e pCBS 8,8%", () => {
    const venda = byTipo(convertRtc2027Batch(guarded()), "Venda");
    const campo = (nome: string) => venda.campos.find((c) => c.campo === nome);

    assert.deepEqual(campo("vTotTrib"), { campo: "vTotTrib", antes: "289.96", depois: "229.21" });
    assert.deepEqual(campo("PIS+COFINS"), {
      campo: "PIS+COFINS",
      antes: "60.75",
      depois: "removido",
    });
    assert.deepEqual(campo("vBCIBSCBS"), { campo: "vBCIBSCBS", antes: "656.77", depois: "717.52" });
    assert.deepEqual(campo("vCBS total"), { campo: "vCBS total", antes: "5.91", depois: "25.26" });
    assert.deepEqual(campo("pCBS"), { campo: "pCBS", antes: "0.90", depois: "8.8" });
    assert.deepEqual(campo("pIBSUF"), { campo: "pIBSUF", antes: "0.10", depois: "0.05" });
    assert.deepEqual(campo("pIBSMun"), { campo: "pIBSMun", antes: "0.00", depois: "0.05" });
    assert.deepEqual(campo("vNFTot"), { campo: "vNFTot", antes: "815.86", depois: "841.80" });
    assert.ok(venda.log.includes("Item 1: vBC IBS/CBS 656.77 + PIS/COFINS 60.75 = 717.52."));
    assert.ok(venda.log.includes("Item 1 <gIBSUF>: diferimento aplicado (vDif = 0.04)."));
    assert.ok(
      venda.log.includes("Item 1 <gCBS>: redução de 60.0000% aplicada (pAliqEfet = 3.5200)."),
    );
  });

  it("vProdLiq tira o DIFAL (vICMSUFDest + vFCPUFDest), igual à base do IBS/CBS", () => {
    const venda = byTipo(
      convertRtc2027Batch(
        guarded(FILES, (name, xml) =>
          name === "venda.xml"
            ? xml.replace(
                "</imposto>",
                "<ICMSUFDest><vICMSUFDest>62.86</vICMSUFDest><vFCPUFDest>1.00</vFCPUFDest></ICMSUFDest></imposto>",
              )
            : xml,
        ),
      ),
      "Venda",
    );

    // 815.86 - 159.09 (ICMS) - 62.86 - 1.00 (DIFAL)
    assert.ok(venda.convertedXml.includes("<vUnComLiq>592.9100000000</vUnComLiq>"));
    assert.ok(venda.convertedXml.includes("<vProdLiq>592.91</vProdLiq>"));
    assert.ok(venda.convertedXml.includes("<vProdLiqTot>592.91</vProdLiqTot>"));
  });

  it("devolução recebe finNFe 5 e tpNFCredito 03 e mantém a natOp original", () => {
    const devolucao = byTipo(convertRtc2027Batch(guarded()), "Devolução");

    assert.deepEqual(
      devolucao.campos.filter((c) => ["natOp", "finNFe", "tpNFCredito"].includes(c.campo)),
      [
        { campo: "finNFe", antes: "4", depois: "5" },
        { campo: "tpNFCredito", antes: "(inexistente)", depois: "03" },
      ],
    );
  });

  it("preserva BOM e declaração original", () => {
    const [remessa] = convertRtc2027Batch(
      guarded(FILES, (name, xml) => (name === "remessa.xml" ? `\uFEFF${xml}` : xml)),
    );

    assert.ok(remessa.convertedXml.startsWith('\uFEFF<?xml version="1.0" encoding="UTF-8"?>\n'));
  });

  it("converte cadeia maior: Remessa, Retorno, Remessa, Retorno, Venda e Devolução", () => {
    const K = (n: number) => `412606782428490001695500500000000${n}1000000012`;
    const [r1, r2, ret1, ret2] = [1, 2, 4, 5].map(K);
    const ref = (k: string) => `<NFref><refNFe>${k}</refNFe></NFref></ide>`;
    const files = [
      guardNfeXml("devolucao.xml", new TextEncoder().encode(fixture("input", "devolucao.xml"))),
      guardNfeXml(
        "venda.xml",
        new TextEncoder().encode(fixture("input", "venda.xml").replaceAll(ret1, ret2)),
      ),
      ...[
        ["retorno2.xml", fixture("input", "retorno.xml").replaceAll(r1, r2).replaceAll(ret1, ret2)],
        [
          "remessa2.xml",
          fixture("input", "remessa.xml")
            .replaceAll(r1, r2)
            .replaceAll("6949", "6905")
            .replace("</ide>", ref(ret1)),
        ],
        ["retorno.xml", fixture("input", "retorno.xml")],
        ["remessa.xml", fixture("input", "remessa.xml")],
      ].map(([name, xml]) => guardNfeXml(name, new TextEncoder().encode(xml))),
    ];

    const notes = convertRtc2027Batch(files);

    assert.deepEqual(
      notes.map((n) => [n.tipo, n.fileName]),
      [
        ["Remessa", "remessa.xml"],
        ["Remessa", "remessa2.xml"],
        ["Retorno", "retorno.xml"],
        ["Retorno", "retorno2.xml"],
        ["Venda", "venda.xml"],
        ["Devolução", "devolucao.xml"],
      ],
    );
  });

  it("emissor com <NFref> na devolução (CFOP 2201, natOp própria): só muda o que a regra exige", () => {
    const natOp = "Retorno por Recusa ou nao localizacao";
    const notes = convertRtc2027Batch(
      guarded(FILES, (name, xml) =>
        name !== "devolucao.xml"
          ? xml
          : xml
              .replace("Devolucao de venda", natOp)
              .replace("<CFOP>1202", "<CFOP>2201")
              .replace(
                /<DFeReferenciado>\s*<chaveAcesso>(\d{44})<\/chaveAcesso>\s*<\/DFeReferenciado>/,
                "",
              )
              .replace(
                "</ide>",
                "<NFref><refNFe>41260678242849000169550050000000071423282896</refNFe></NFref></ide>",
              ),
      ),
    );
    const devolucao = byTipo(notes, "Devolução");
    const venda = byTipo(notes, "Venda");

    assert.equal(devolucao.tipo, "Devolução");
    assert.ok(devolucao.convertedXml.includes(`<refNFe>${venda.chave}</refNFe>`));
    assert.ok(!devolucao.convertedXml.includes("<DFeReferenciado>"));
    assert.ok(devolucao.convertedXml.includes("<CFOP>2201</CFOP>"));
    assert.ok(devolucao.convertedXml.includes(`<natOp>${natOp}</natOp>`));
    assert.ok(devolucao.convertedXml.includes("<tpNFCredito>03</tpNFCredito>"));
  });

  it("tPag 90 (sem pagamento) mantém vPag 0.00; com pagamento, vPag acompanha o vNFTot", () => {
    const notes = convertRtc2027Batch(guarded());

    assert.ok(byTipo(notes, "Remessa").convertedXml.includes("<vPag>0.00</vPag>"));
    assert.ok(byTipo(notes, "Retorno").convertedXml.includes("<vPag>0.00</vPag>"));
    const venda = byTipo(notes, "Venda").convertedXml;
    assert.equal(venda.match(/<vNFTot>([^<]+)</)![1], venda.match(/<vPag>([^<]+)</)![1]);
  });

  it("bloqueia lote com 3 notas", () => {
    const details = blockedDetails(() => convertRtc2027Batch(guarded(FILES.slice(0, 3))));

    assert.ok(details.includes("O lote deve ter ao menos 4 NF-e, mas tem 3."));
    assert.ok(details.includes("Nota de Devolução AUSENTE."));
  });

  it("bloqueia lote com duas vendas", () => {
    const xmls = guarded();
    const details = blockedDetails(() => convertRtc2027Batch([...xmls.slice(0, 3), xmls[2]]));

    assert.ok(details.some((d) => d.startsWith("Mais de uma nota de Venda")));
  });

  it("bloqueia vínculo quebrado entre Venda e Retorno", () => {
    const details = blockedDetails(() =>
      convertRtc2027Batch(
        guarded(FILES, (name, xml) =>
          name === "venda.xml"
            ? xml.replace(
                "<refNFe>41260678242849000169550050000000041000000012",
                "<refNFe>41260678242849000169550050000000099999999999",
              )
            : xml,
        ),
      ),
    );

    assert.ok(details.some((d) => d.startsWith("Vínculo quebrado: Venda")));
  });

  it("aceita vários <detPag> (Amazon): mantém os menores e o maior absorve a diferença", () => {
    // 815.86 vira 715.86 (cartão) + 100.00 (vale): mesmo total, duas formas de pagamento.
    const notes = convertRtc2027Batch(
      guarded(FILES, (name, xml) =>
        name === "venda.xml"
          ? xml.replace(
              /(<detPag>[\s\S]*?<\/detPag>)/,
              (pag) =>
                pag.replace("<vPag>815.86</vPag>", "<vPag>715.86</vPag>") +
                "<detPag><tPag>05</tPag><vPag>100.00</vPag></detPag>",
            )
          : xml,
      ),
    );
    const venda = byTipo(notes, "Venda").convertedXml;
    const vPags = [...venda.matchAll(/<vPag>([^<]+)</g)].map((m) => Number(m[1]));
    const vNFTot = Number(venda.match(/<vNFTot>([^<]+)</)![1]);

    assert.equal(vPags.length, 2);
    assert.equal(vPags[1], 100);
    assert.equal((vPags[0] + vPags[1]).toFixed(2), vNFTot.toFixed(2));
  });

  it("bloqueia valor numérico inválido em vez de quebrar", () => {
    const details = blockedDetails(() =>
      convertRtc2027Batch(
        guarded(FILES, (name, xml) =>
          name === "venda.xml" ? xml.replace("<vPIS>10.84</vPIS>", "<vPIS>abc</vPIS>") : xml,
        ),
      ),
    );

    assert.deepEqual(details, ["Valor numérico inválido em <vPIS>: 'abc'."]);
  });

  it("bloqueia exponente gigante sem travar (DoS no toFixed)", () => {
    const started = Date.now();
    const details = blockedDetails(() =>
      convertRtc2027Batch(
        guarded(FILES, (name, xml) =>
          name === "venda.xml"
            ? xml.replace("<vPIS>10.84</vPIS>", "<vPIS>1e100000000</vPIS>")
            : xml,
        ),
      ),
    );

    assert.deepEqual(details, ["Valor numérico inválido em <vPIS>: '1e100000000'."]);
    assert.ok(Date.now() - started < 2000);
  });

  it("corta texto do usuário ecoado na mensagem de erro", () => {
    const details = blockedDetails(() =>
      convertRtc2027Batch(
        guarded(FILES, (name, xml) =>
          name === "venda.xml"
            ? xml.replace("<vPIS>10.84</vPIS>", `<vPIS>${"9".repeat(500)}</vPIS>`)
            : xml,
        ),
      ),
    );

    assert.equal(details[0], `Valor numérico inválido em <vPIS>: '${"9".repeat(60)}…'.`);
  });

  it("zera vTotTrib que ficaria negativo e avisa", () => {
    const venda = byTipo(
      convertRtc2027Batch(
        guarded(FILES, (name, xml) =>
          name === "venda.xml"
            ? xml.replaceAll("<vTotTrib>289.96</vTotTrib>", "<vTotTrib>1.00</vTotTrib>")
            : xml,
        ),
      ),
      "Venda",
    );

    assert.ok(venda.avisos.includes("Item 1: vTotTrib ficaria negativo; ajustado para 0.00."));
    assert.ok(venda.avisos.includes("vTotTrib do total ficaria negativo; ajustado para 0.00."));
  });
});

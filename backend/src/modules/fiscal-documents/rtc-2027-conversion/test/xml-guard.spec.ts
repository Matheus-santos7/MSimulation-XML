import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "vitest";
import { MAX_XML_BYTES, UnsafeXmlError, guardNfeXml } from "../rules/xml-guard.js";
import { sanitizeXmlFileName } from "../rtc-2027-conversion-upload.js";

const VALID = readFileSync(new URL("./fixtures/input/venda.xml", import.meta.url), "utf-8");
const NFE_ROOT = '<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">';

function rejects(content: string | Uint8Array, motivo: RegExp): void {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  assert.throws(
    () => guardNfeXml("ataque.xml", bytes),
    (err: unknown) => err instanceof UnsafeXmlError && motivo.test(err.message),
  );
}

describe("guardNfeXml", () => {
  it("aceita uma NF-e legítima e guarda a declaração original", () => {
    const guarded = guardNfeXml("venda.xml", new TextEncoder().encode(VALID));

    assert.equal(guarded.declaration, '<?xml version="1.0" encoding="UTF-8"?>\n');
    assert.equal(guarded.document.documentElement?.localName, "nfeProc");
  });

  it("recusa XXE com entidade externa (file://)", () => {
    rejects(
      `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>${NFE_ROOT}&xxe;</nfeProc>`,
      /DOCTYPE\/ENTITY/,
    );
  });

  it("recusa billion laughs (expansão de entidades)", () => {
    rejects(
      '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;">]><lolz>&lol2;</lolz>',
      /DOCTYPE\/ENTITY/,
    );
  });

  it("recusa DOCTYPE mesmo sem entidade e em minúsculas", () => {
    rejects(`<!doctype nfeProc SYSTEM "http://evil/x.dtd">${NFE_ROOT}</nfeProc>`, /DOCTYPE/);
  });

  it("recusa instrução de processamento injetada", () => {
    rejects(
      VALID.replace("<NFe>", '<?xml-stylesheet href="http://evil/x.xsl"?><NFe>'),
      /instruções/,
    );
  });

  it("recusa arquivo acima de 500 KB", () => {
    rejects(new Uint8Array(MAX_XML_BYTES + 1), /maior que 500 KB/);
  });

  it("recusa arquivo vazio", () => {
    rejects(new Uint8Array(0), /vazio/);
  });

  it("recusa bytes que não são UTF-8", () => {
    rejects(new Uint8Array([0x3c, 0x61, 0xff, 0xfe, 0x3e]), /UTF-8/);
  });

  it("recusa encoding declarado diferente de UTF-8", () => {
    rejects(VALID.replace('encoding="UTF-8"', 'encoding="ISO-8859-1"'), /ISO-8859-1/);
  });

  it("recusa XML malformado", () => {
    rejects(VALID.replace("</nfeProc>", ""), /malformado/);
  });

  it("recusa HTML/XML fora do namespace da NF-e", () => {
    rejects("<html><body><script>alert(1)</script></body></html>", /não é uma NF-e/);
    rejects('<nfeProc versao="4.00"><NFe/></nfeProc>', /não é uma NF-e/);
  });

  it("recusa aninhamento patológico", () => {
    rejects(`${NFE_ROOT}${"<a>".repeat(100)}${"</a>".repeat(100)}</nfeProc>`, /aninhado demais/);
  });

  it("recusa NF-e sem chave de 44 dígitos", () => {
    rejects(VALID.replace(/Id="NFe\d{44}"/, 'Id="NFe123"'), /44 dígitos/);
  });

  it("recusa xml-stylesheet disfarçado de declaração XML", () => {
    rejects(
      VALID.replace(
        /^<\?xml[^>]*\?>/,
        '<?xml-stylesheet type="text/xsl" href="https://evil/x.xsl"?>',
      ),
      /instruções/,
    );
  });

  it("recusa tag com atributos demais antes do parse (DoS quadrático do xmldom)", () => {
    const attrs = Array.from({ length: 20_000 }, (_, i) => ` a${i}="1"`).join("");

    rejects(VALID.replace("<NFe>", `<NFe${attrs}>`), /tag grande demais/);
  });

  it("recusa declarações xmlns em excesso antes do parse", () => {
    const nested = Array.from({ length: 50 }, (_, i) => `<p${i}:x xmlns:p${i}="urn:${i}">`).join(
      "",
    );

    rejects(VALID.replace("<NFe>", `${nested}<NFe>`), /namespaces demais/);
  });

  it("recusa a barreira em tempo linear mesmo com muitos '<' sem '>'", () => {
    const started = Date.now();

    rejects(`${NFE_ROOT}${"<".repeat(400_000)}`, /elementos demais|malformado/);
    assert.ok(Date.now() - started < 2000);
  });
});

describe("sanitizeXmlFileName", () => {
  it("remove caminho e caracteres que quebrariam o Content-Disposition", () => {
    assert.equal(sanitizeXmlFileName('../../etc/pa"ss\r\nwd.xml', 0), "pa_ss__wd.xml");
    assert.equal(sanitizeXmlFileName("C:\\temp\\nota 1.XML", 0), "nota_1.XML");
  });

  it("garante extensão .xml e nome padrão", () => {
    assert.equal(sanitizeXmlFileName("nota", 0), "nota.xml");
    assert.equal(sanitizeXmlFileName("", 2), "nota-3.xml");
    assert.equal(sanitizeXmlFileName("...", 0), "nota-1.xml");
  });
});

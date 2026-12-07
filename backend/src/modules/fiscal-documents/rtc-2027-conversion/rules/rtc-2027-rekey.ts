import type { CharacterData, Element, Node } from "@xmldom/xmldom";
import { isElement, isText, setText, textOf, type Doc } from "./rtc-2027-xml.js";

/**
 * Redata a cadeia: `dhEmi` (e `dhSaiEnt`/`dhRecbto`, que não podem ser anteriores) passam para o
 * instante da conversão e a chave de acesso é refeita com o AAMM de hoje e o DV novo. A chave
 * nova substitui a antiga em todo lugar onde ela aparece (Id, `refNFe`, `chaveAcesso`,
 * `infDoc/infNFe/chave`, `chNFe`/`chCTe` do protocolo, URI da assinatura, QR Code), então a
 * cadeia de referências herda a mudança. A assinatura continua inválida, como em toda a conversão.
 *
 * shortcut: fuso fixo -03:00 (o Brasil não tem horário de verão desde 2019); revisar se voltar.
 */

const SAO_PAULO = "America/Sao_Paulo";
const OFFSET = "-03:00";
const CHAVE_RE = /\d{44}/g;
const DATE_TAGS = ["dhEmi", "dhSaiEnt", "dhRecbto"];

export type Issued = { timestamp: string; aamm: string };

export function issuedAt(now: Date): Issued {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: SAO_PAULO,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );

  return {
    timestamp: `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${OFFSET}`,
    aamm: `${p.year!.slice(2)}${p.month}`,
  };
}

/** Dígito verificador da chave de acesso: módulo 11, pesos 2 a 9 da direita para a esquerda. */
export function chaveDigit(base43: string): string {
  let sum = 0;
  let weight = 2;
  for (let i = base43.length - 1; i >= 0; i--) {
    sum += Number(base43[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const rest = sum % 11;

  return String(rest < 2 ? 0 : 11 - rest);
}

/** Troca o AAMM (posições 3 a 6) e recalcula o DV. Estrutura: cUF AAMM CNPJ mod série nº tpEmis cód DV. */
export function rekeyChave(chave: string, aamm: string): string {
  const base = chave.slice(0, 2) + aamm + chave.slice(6, 43);

  return base + chaveDigit(base);
}

function swapKeys(value: string, keys: Map<string, string>): string {
  return value.replace(CHAVE_RE, (k) => keys.get(k) ?? k);
}

function replaceKeys(node: Node, keys: Map<string, string>): void {
  if (isElement(node)) {
    const attrs = Array.from({ length: node.attributes.length }, (_, i) => node.attributes.item(i)!);
    for (const attr of attrs) {
      const next = swapKeys(attr.value, keys);
      if (next !== attr.value) node.setAttribute(attr.name, next);
    }
  } else if (isText(node)) {
    const text = node as CharacterData;
    text.data = swapKeys(text.data, keys);
  }
  for (let child = node.firstChild; child; child = child.nextSibling) replaceKeys(child, keys);
}

function elementsNamed(root: Element, name: string): Element[] {
  return Array.from(root.getElementsByTagNameNS("*", name));
}

/** Aplica a nova chave e a nova data em todos os documentos do lote; atualiza `chave` e o relatório. */
export function redateBatch(docs: (Doc & { chave: string })[], now: Date): void {
  const { timestamp, aamm } = issuedAt(now);
  const keys = new Map(docs.map((d) => [d.chave, rekeyChave(d.chave, aamm)]));

  for (const doc of docs) {
    const chave = keys.get(doc.chave)!;
    doc.antes.set("chave de acesso", doc.chave);
    doc.depois.set("chave de acesso", chave);

    const emi = elementsNamed(doc.root, "dhEmi")[0];
    doc.antes.set("dhEmi", textOf(emi ?? null));
    doc.depois.set("dhEmi", timestamp);
    for (const tag of DATE_TAGS) elementsNamed(doc.root, tag).forEach((el) => setText(el, timestamp));
    for (const dv of elementsNamed(doc.root, "cDV")) setText(dv, chave.slice(43));

    doc.log.push(`Chave de acesso refeita para ${aamm.slice(2)}/${aamm.slice(0, 2)}: ${chave}.`);
    doc.chave = chave;
  }

  for (const doc of docs) replaceKeys(doc.root, keys);
}

import { Decimal } from "decimal.js";
import { XMLSerializer, type Element, type Node } from "@xmldom/xmldom";
import * as C from "./rtc-2027.constants.js";

/** Peças comuns às conversões de NF-e e CT-e para o layout RTC 2027 (DOM, decimal, relatório). */

/** Ordem da cadeia no lote; os CT-e são opcionais. */
export const DOCUMENT_TYPES = [
  "Remessa",
  "CT-e Remessa",
  "Retorno",
  "Venda",
  "CT-e Venda",
  "Devolução",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export type ReportField = { campo: string; antes: string; depois: string };

export type ConvertedNote = {
  tipo: DocumentType;
  chave: string;
  fileName: string;
  convertedXml: string;
  campos: ReportField[];
  log: string[];
  avisos: string[];
};

/** Lote recusado pela trava de consistência; `details` lista cada motivo. */
export class Rtc2027BatchBlockedError extends Error {
  constructor(readonly details: string[]) {
    super("Lote bloqueado — nenhuma alteração foi feita");
    this.name = "Rtc2027BatchBlockedError";
  }
}

// Mesmo contexto do `decimal` do Python: 28 dígitos, meio-par nas operações; o arredondamento
// explícito (`arred`) é meio-para-cima.
export const Dec = Decimal.clone({ precision: 28, rounding: Decimal.ROUND_HALF_EVEN });
export type Dec = Decimal;

export const ZERO = new Dec(0);
export const ALIQ_CBS = new Dec(C.ALIQUOTA_CBS);
export const ALIQ_IBS_UF = new Dec(C.ALIQUOTA_IBS_UF_2027);
export const ALIQ_IBS_MUN = new Dec(C.ALIQUOTA_IBS_MUN_2027);
export const MONEY_PLACES = 2;
export const UNIT_PLACES = 10;
const DEFAULT_PLACES = 4;
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const CDATA_NODE = 4;

/** O que o relatório e o cálculo de grupo precisam saber do documento. */
export type Doc = {
  fileName: string;
  declaration: string;
  root: Element;
  tipo: string;
  antes: Map<string, string>;
  depois: Map<string, string>;
  log: string[];
  avisos: string[];
};

// ---------------------------------------------------------------------------
// Utilitários de DOM (equivalentes ao ElementPath do lxml com o namespace da NF-e)
// ---------------------------------------------------------------------------
export const isElement = (node: Node): node is Element => node.nodeType === ELEMENT_NODE;
export const isText = (node: Node) => node.nodeType === TEXT_NODE || node.nodeType === CDATA_NODE;
export const local = (node: Node) => (isElement(node) ? (node.localName ?? "") : "");

function childElements(el: Element, name: string): Element[] {
  const out: Element[] = [];
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (!isElement(child)) continue;
    if (name === "*" || (child.namespaceURI === el.namespaceURI && child.localName === name)) {
      out.push(child);
    }
  }

  return out;
}

export function findAll(el: Element | null | undefined, path: string): Element[] {
  if (!el) return [];

  return path
    .split("/")
    .reduce<Element[]>((nodes, step) => nodes.flatMap((n) => childElements(n, step)), [el]);
}

export function find(el: Element | null | undefined, path: string): Element | null {
  return findAll(el, path)[0] ?? null;
}

export function textOf(el: Element | null): string {
  return el?.textContent ?? "";
}

export function setText(el: Element, value: string): void {
  while (el.firstChild) el.removeChild(el.firstChild);
  el.appendChild(el.ownerDocument!.createTextNode(value));
}

/** Formato dos valores da NF-e. Barra exponente (`1e100000000` travaria o `toFixed`) e lixo. */
const NUMERIC_RE = /^-?\d{1,15}(\.\d{1,10})?$/;
/** Texto do usuário que volta em mensagem de erro/relatório (natOp tem 60 no layout). */
const MAX_ECHO = 60;

export const clip = (texto: string) =>
  texto.length > MAX_ECHO ? `${texto.slice(0, MAX_ECHO)}…` : texto;

export function dec(el: Element | null): Dec {
  const raw = (el?.textContent ?? "0").trim() || "0";
  if (!NUMERIC_RE.test(raw)) {
    throw new Rtc2027BatchBlockedError([
      `Valor numérico inválido em <${local(el!)}>: '${clip(raw)}'.`,
    ]);
  }

  return new Dec(raw);
}

export function arred(value: Dec, places = MONEY_PLACES): string {
  return value.toDecimalPlaces(places, Decimal.ROUND_HALF_UP).toFixed(places);
}

/** Mantém a mesma quantidade de casas decimais do valor original. */
export function casasDecimais(texto: string | null, padrao = DEFAULT_PLACES): number {
  const t = (texto ?? "").trim();

  return t.includes(".") ? Math.min(t.split(".")[1].length, UNIT_PLACES) : padrao;
}

export function normalizar(texto: string): string {
  return texto
    .normalize("NFKD")
    .replace(/\p{Mn}/gu, "")
    .toUpperCase();
}

export function soma(el: Element | null, caminhos: string[]): Dec {
  return caminhos.reduce((acc, c) => findAll(el, c).reduce((s, e) => s.plus(dec(e)), acc), ZERO);
}

/** Irmãos que contam como posição no lxml (tudo menos texto). */
export function positionalChildren(el: Element): Node[] {
  const out: Node[] = [];
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (!isText(child)) out.push(child);
  }

  return out;
}

/** `remove` do lxml: tira a tag e o texto que vem depois dela (o "tail"). */
export function removeWithTail(el: Element): void {
  const parent = el.parentNode!;
  while (el.nextSibling && isText(el.nextSibling)) parent.removeChild(el.nextSibling);
  parent.removeChild(el);
}

export function required(el: Element | null, path: string, contexto: string): Element {
  const found = find(el, path);
  if (!found) {
    throw new Rtc2027BatchBlockedError([`${contexto}: <${path}> não encontrado.`]);
  }

  return found;
}

/** Recalcula gIBSUF, gIBSMun ou gCBS (`rotulo`: "Item 1", "Prestação") com gRed (alíquota efetiva) e gDif (diferimento). */
export function calcularGrupo(
  n: Doc,
  rotulo: string,
  grupo: Element,
  tagP: string,
  tagV: string,
  vbc: Dec,
  aliquotaNova?: Dec,
): [Dec, Dec] {
  const ctx = `${n.tipo} ${rotulo.toLowerCase()} <${local(grupo)}>`;
  const p = required(grupo, tagP, ctx);
  if (aliquotaNova) setText(p, arred(aliquotaNova, casasDecimais(textOf(p))));
  let aliquota = dec(p);

  const gred = find(grupo, "gRed");
  if (gred) {
    const predEl = required(gred, "pRedAliq", ctx);
    const pred = dec(predEl);
    const efet = required(gred, "pAliqEfet", ctx);
    const casas = casasDecimais(textOf(efet));
    aliquota = new Dec(arred(aliquota.times(new Dec(1).minus(pred.div(100))), casas));
    setText(efet, aliquota.toFixed(casas));
    n.log.push(
      `${rotulo} <${local(grupo)}>: redução de ${textOf(predEl).trim()}% aplicada (pAliqEfet = ${aliquota.toFixed(casas)}).`,
    );
  }

  const bruto = new Dec(arred(vbc.times(aliquota).div(100)));
  let vdif = ZERO;
  const gdif = find(grupo, "gDif");
  if (gdif) {
    vdif = new Dec(arred(bruto.times(dec(required(gdif, "pDif", ctx))).div(100)));
    setText(required(gdif, "vDif", ctx), vdif.toFixed(MONEY_PLACES));
    n.log.push(
      `${rotulo} <${local(grupo)}>: diferimento aplicado (vDif = ${vdif.toFixed(MONEY_PLACES)}).`,
    );
  }
  const valor = bruto.minus(vdif);
  setText(required(grupo, tagV, ctx), valor.toFixed(MONEY_PLACES));

  return [valor, vdif];
}

export function serialize(n: Doc): string {
  return n.declaration + new XMLSerializer().serializeToString(n.root);
}

export function report(n: Doc): ReportField[] {
  return [...n.antes].map(([campo, antes]) => ({
    campo,
    antes,
    depois: n.depois.get(campo) ?? "",
  }));
}

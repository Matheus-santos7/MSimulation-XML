import { Decimal } from "decimal.js";
import { XMLSerializer, type Element, type Node } from "@xmldom/xmldom";
import * as C from "./rtc-2027.constants.js";
import { NFE_NAMESPACE, type GuardedXml } from "./xml-guard.js";

/**
 * Conversão de um lote (Remessa, Retorno, Venda, Devolução) de NF-e para o layout RTC 2027.
 * Porte 1:1 do `manipulador.py`: mesma ordem de regras, mesmos textos de relatório e o mesmo
 * tratamento de espaço em branco do lxml (`remove` leva o texto que segue a tag; `insert`
 * entra antes do irmão seguinte). A `<Signature>` e o protocolo não são tocados.
 *
 * shortcut: porta do script Python; vale até 01/01/2027, quando o XML já nasce no layout novo.
 */

export const NOTE_TYPES = ["Remessa", "Retorno", "Venda", "Devolução"] as const;
export type NoteType = (typeof NOTE_TYPES)[number];

export type ReportField = { campo: string; antes: string; depois: string };

export type ConvertedNote = {
  tipo: NoteType;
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
const Dec = Decimal.clone({ precision: 28, rounding: Decimal.ROUND_HALF_EVEN });
type Dec = Decimal;

const ZERO = new Dec(0);
const ALIQ_CBS = new Dec(C.ALIQUOTA_CBS);
const MONEY_PLACES = 2;
const UNIT_PLACES = 10;
const DEFAULT_PLACES = 4;
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const CDATA_NODE = 4;

type Note = {
  fileName: string;
  declaration: string;
  root: Element;
  infNFe: Element;
  ide: Element;
  chave: string;
  tipo: NoteType | "?";
  natOp: string;
  cfop: string;
  refNFe: string[];
  dfeRef: string[];
  pisCofinsItem: Map<string, Dec>;
  antes: Map<string, string>;
  depois: Map<string, string>;
  log: string[];
  avisos: string[];
};

// ---------------------------------------------------------------------------
// Utilitários de DOM (equivalentes ao ElementPath do lxml com o namespace da NF-e)
// ---------------------------------------------------------------------------
const isElement = (node: Node): node is Element => node.nodeType === ELEMENT_NODE;
const isText = (node: Node) => node.nodeType === TEXT_NODE || node.nodeType === CDATA_NODE;
const local = (node: Node) => (isElement(node) ? (node.localName ?? "") : "");

function childElements(el: Element, name: string): Element[] {
  const out: Element[] = [];
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (!isElement(child)) continue;
    if (name === "*" || (child.namespaceURI === NFE_NAMESPACE && child.localName === name)) {
      out.push(child);
    }
  }

  return out;
}

function findAll(el: Element | null | undefined, path: string): Element[] {
  if (!el) return [];

  return path
    .split("/")
    .reduce<Element[]>((nodes, step) => nodes.flatMap((n) => childElements(n, step)), [el]);
}

function find(el: Element | null | undefined, path: string): Element | null {
  return findAll(el, path)[0] ?? null;
}

function textOf(el: Element | null): string {
  return el?.textContent ?? "";
}

function setText(el: Element, value: string): void {
  while (el.firstChild) el.removeChild(el.firstChild);
  el.appendChild(el.ownerDocument!.createTextNode(value));
}

/** Formato dos valores da NF-e. Barra exponente (`1e100000000` travaria o `toFixed`) e lixo. */
const NUMERIC_RE = /^-?\d{1,15}(\.\d{1,10})?$/;
/** Texto do usuário que volta em mensagem de erro/relatório (natOp tem 60 no layout). */
const MAX_ECHO = 60;

const clip = (texto: string) => (texto.length > MAX_ECHO ? `${texto.slice(0, MAX_ECHO)}…` : texto);

function dec(el: Element | null): Dec {
  const raw = (el?.textContent ?? "0").trim() || "0";
  if (!NUMERIC_RE.test(raw)) {
    throw new Rtc2027BatchBlockedError([
      `Valor numérico inválido em <${local(el!)}>: '${clip(raw)}'.`,
    ]);
  }

  return new Dec(raw);
}

function arred(value: Dec, places = MONEY_PLACES): string {
  return value.toDecimalPlaces(places, Decimal.ROUND_HALF_UP).toFixed(places);
}

/** Mantém a mesma quantidade de casas decimais do valor original. */
function casasDecimais(texto: string | null, padrao = DEFAULT_PLACES): number {
  const t = (texto ?? "").trim();

  return t.includes(".") ? Math.min(t.split(".")[1].length, UNIT_PLACES) : padrao;
}

function normalizar(texto: string): string {
  return texto
    .normalize("NFKD")
    .replace(/\p{Mn}/gu, "")
    .toUpperCase();
}

function soma(el: Element | null, caminhos: string[]): Dec {
  return caminhos.reduce((acc, c) => findAll(el, c).reduce((s, e) => s.plus(dec(e)), acc), ZERO);
}

/** Irmãos que contam como posição no lxml (tudo menos texto). */
function positionalChildren(el: Element): Node[] {
  const out: Node[] = [];
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (!isText(child)) out.push(child);
  }

  return out;
}

/** `remove` do lxml: tira a tag e o texto que vem depois dela (o "tail"). */
function removeWithTail(el: Element): void {
  const parent = el.parentNode!;
  while (el.nextSibling && isText(el.nextSibling)) parent.removeChild(el.nextSibling);
  parent.removeChild(el);
}

function required(el: Element | null, path: string, contexto: string): Element {
  const found = find(el, path);
  if (!found) {
    throw new Rtc2027BatchBlockedError([`${contexto}: <${path}> não encontrado.`]);
  }

  return found;
}

// ---------------------------------------------------------------------------
// Carga e classificação
// ---------------------------------------------------------------------------
function carregar(xml: GuardedXml): Note {
  const root = xml.document.documentElement!;
  const infNFe = xml.document.getElementsByTagNameNS(NFE_NAMESPACE, "infNFe")[0];
  const chave = (infNFe.getAttribute("Id") ?? "").replace(/^NFe/, "");
  const ide = required(infNFe, "ide", xml.fileName);
  const cfops = findAll(infNFe, "det/prod/CFOP")
    .map((e) => textOf(e).trim())
    .filter(Boolean);

  const note: Note = {
    fileName: xml.fileName,
    declaration: xml.declaration,
    root,
    infNFe,
    ide,
    chave,
    tipo: "?",
    natOp: textOf(find(ide, "natOp")).trim(),
    cfop: cfops[0] ?? "",
    refNFe: findAll(ide, "NFref/refNFe")
      .map((e) => textOf(e).trim())
      .filter(Boolean),
    dfeRef: findAll(infNFe, "det/DFeReferenciado/chaveAcesso")
      .map((e) => textOf(e).trim())
      .filter(Boolean),
    pisCofinsItem: new Map(),
    antes: new Map(),
    depois: new Map(),
    log: [],
    avisos: [],
  };
  const distintos = [...new Set(cfops)].sort();
  if (distintos.length > 1) {
    note.avisos.push(
      `Itens com CFOPs diferentes [${distintos.map((c) => `'${c}'`).join(", ")}]; usado o do 1º item (${note.cfop}).`,
    );
  }

  return note;
}

function classificar(n: Note): NoteType | "?" {
  const nat = normalizar(n.natOp);
  if (C.NATOP_CHAVES_DEVOLUCAO.some((k) => nat.includes(k))) return "Devolução";

  const emRemessa = C.CFOPS_REMESSA.includes(n.cfop);
  const emRetorno = C.CFOPS_RETORNO.includes(n.cfop);
  if (emRemessa && emRetorno) return n.refNFe.length > 0 ? "Retorno" : "Remessa";
  if (emRemessa) return "Remessa";
  if (emRetorno) return "Retorno";
  if (C.NATOP_CHAVES_VENDA.some((k) => nat.includes(k))) return "Venda";
  if (C.CFOPS_VENDA.includes(n.cfop)) return "Venda";
  if (C.CFOPS_DEVOLUCAO.includes(n.cfop)) return "Devolução";

  return "?";
}

// ---------------------------------------------------------------------------
// Criação de tags ausentes
// ---------------------------------------------------------------------------
/** Filho `nome` de `pai`; se não existir, cria na posição do schema (após o último de `depoisDe`). */
function garantir(
  n: Note,
  pai: Element,
  nome: string,
  depoisDe: string[] = [],
  valor: string | null = "0.00",
): Element {
  const existente = find(pai, nome);
  if (existente) return existente;

  const el = pai.ownerDocument!.createElementNS(NFE_NAMESPACE, nome);
  if (valor !== null) setText(el, valor);
  const irmaos = positionalChildren(pai);
  let pos = 0;
  irmaos.forEach((filho, i) => {
    if (depoisDe.includes(local(filho))) pos = i + 1;
  });
  pai.insertBefore(el, irmaos[pos] ?? null);
  n.log.push(`Tag <${local(pai)}>/<${nome}> não existia; criada${valor ? ` com ${valor}` : ""}.`);

  return el;
}

function criarTagsAusentes(n: Note): void {
  const inf = n.infNFe;

  for (const det of findAll(inf, "det")) {
    const gibscbs = find(det, "imposto/IBSCBS/gIBSCBS");
    if (gibscbs) {
      garantir(n, gibscbs, "vBC");
      const guf = garantir(n, gibscbs, "gIBSUF", ["vBC"], null);
      garantir(n, guf, "pIBSUF");
      garantir(n, guf, "vIBSUF", ["pIBSUF", "gDif", "gDevTrib", "gRed"]);
      const gmun = garantir(n, gibscbs, "gIBSMun", ["vBC", "gIBSUF"], null);
      garantir(n, gmun, "pIBSMun");
      garantir(n, gmun, "vIBSMun", ["pIBSMun", "gDif", "gDevTrib", "gRed"]);
      garantir(n, gibscbs, "vIBS", ["vBC", "gIBSUF", "gIBSMun"]);
      const gcbs = garantir(n, gibscbs, "gCBS", ["vBC", "gIBSUF", "gIBSMun", "vIBS"], null);
      garantir(n, gcbs, "pCBS");
      garantir(n, gcbs, "vCBS", ["pCBS", "gDif", "gDevTrib", "gRed"]);
    }
    if (!find(det, "vItem")) {
      const vprod = find(det, "prod/vProd");
      garantir(
        n,
        det,
        "vItem",
        ["prod", "imposto", "impostoDevol", "infAdProd", "obsItem"],
        vprod ? textOf(vprod) : "0.00",
      );
    }
  }

  const total = required(inf, "total", `${n.fileName}`);
  const tot = garantir(n, total, "IBSCBSTot", ["ICMSTot", "ISSQNtot", "retTrib", "ISTot"], null);
  garantir(n, tot, "vBCIBSCBS");
  // Schema: com <IBSCBSTot>, <gIBS> e <gCBS> são obrigatórios (mesmo zerados)
  const gibs = garantir(n, tot, "gIBS", ["vBCIBSCBS"], null);
  for (const [sub, campoV] of [
    ["gIBSUF", "vIBSUF"],
    ["gIBSMun", "vIBSMun"],
  ] as const) {
    const g = garantir(n, gibs, sub, sub === "gIBSMun" ? ["gIBSUF"] : [], null);
    const anteriores: string[] = [];
    for (const nome of ["vDif", "vDevTrib", campoV]) {
      garantir(n, g, nome, [...anteriores]);
      anteriores.push(nome);
    }
  }
  const antIbs = ["gIBSUF", "gIBSMun"];
  for (const nome of ["vIBS", "vCredPres", "vCredPresCondSus"]) {
    garantir(n, gibs, nome, [...antIbs]);
    antIbs.push(nome);
  }
  const gcbs = garantir(n, tot, "gCBS", ["vBCIBSCBS", "gIBS"], null);
  const antCbs: string[] = [];
  for (const nome of ["vDif", "vDevTrib", "vCBS", "vCredPres", "vCredPresCondSus"]) {
    garantir(n, gcbs, nome, [...antCbs]);
    antCbs.push(nome);
  }
  const vnf = find(total, "ICMSTot/vNF");
  garantir(
    n,
    total,
    "vNFTot",
    ["ICMSTot", "ISSQNtot", "retTrib", "ISTot", "IBSCBSTot"],
    vnf ? textOf(vnf) : "0.00",
  );

  // Pagamento: cria um <detPag> "sem pagamento" se não houver nenhum
  const pag = garantir(
    n,
    inf,
    "pag",
    [
      "ide",
      "emit",
      "avulsa",
      "dest",
      "retirada",
      "entrega",
      "autXML",
      "det",
      "total",
      "transp",
      "cobr",
    ],
    null,
  );
  if (findAll(pag, "detPag").length === 0) {
    const detPag = garantir(n, pag, "detPag", [], null);
    garantir(n, detPag, "tPag", [], "90");
    garantir(n, detPag, "vPag", ["indPag", "tPag", "xPag"]);
  }
}

// ---------------------------------------------------------------------------
// 1. Trava de consistência
// ---------------------------------------------------------------------------
function validarLote(notas: Note[]): Record<NoteType, Note> {
  const erros: string[] = [];
  const porTipo = new Map<NoteType, Note[]>(NOTE_TYPES.map((t) => [t, []]));

  for (const n of notas) {
    n.tipo = classificar(n);
    if (n.tipo === "?") {
      erros.push(
        `${n.fileName}: tipo não identificado (natOp='${clip(n.natOp)}', CFOP=${clip(n.cfop)}).`,
      );
    } else {
      porTipo.get(n.tipo)!.push(n);
    }
  }

  if (notas.length !== NOTE_TYPES.length) {
    erros.push(`O lote deve ter exatamente 4 XMLs, mas tem ${notas.length}.`);
  }
  for (const [tipo, lista] of porTipo) {
    if (lista.length === 0) erros.push(`Nota de ${tipo} AUSENTE.`);
    else if (lista.length > 1) {
      erros.push(`Mais de uma nota de ${tipo}: ${lista.map((x) => x.fileName).join(", ")}.`);
    }
  }
  if (erros.length > 0) throw new Rtc2027BatchBlockedError(erros);

  const nf = Object.fromEntries(NOTE_TYPES.map((t) => [t, porTipo.get(t)![0]])) as Record<
    NoteType,
    Note
  >;
  const vinculos: [NoteType, NoteType, string[], string][] = [
    ["Retorno", "Remessa", nf.Retorno.refNFe, "<refNFe>"],
    ["Venda", "Retorno", nf.Venda.refNFe, "<refNFe>"],
    ["Devolução", "Venda", nf["Devolução"].dfeRef, "<DFeReferenciado>/<chaveAcesso>"],
  ];
  for (const [origem, destino, refs, tag] of vinculos) {
    if (!refs.includes(nf[destino].chave)) {
      const encontrado = refs.length
        ? `[${refs.map((r) => `'${clip(r)}'`).join(", ")}]`
        : "nenhuma referência";
      erros.push(
        `Vínculo quebrado: ${origem} (${nf[origem].chave}) não referencia a ${destino} ` +
          `(${nf[destino].chave}) em ${tag}. Encontrado: ${encontrado}.`,
      );
    }
  }

  for (const n of Object.values(nf)) criarTagsAusentes(n);

  for (const n of Object.values(nf)) {
    const detPags = findAll(n.infNFe, "pag/detPag");
    if (detPags.length !== 1) {
      erros.push(
        `${n.tipo} (${n.fileName}): possui ${detPags.length} <detPag>/<vPag>. ` +
          "Deve haver exatamente 1 — remova os excedentes e rode novamente.",
      );
    }
    const temCbs = find(n.infNFe, "det/imposto/IBSCBS/gIBSCBS") !== null;
    if (temCbs && !find(n.infNFe, "total/IBSCBSTot/gCBS/vCBS")) {
      erros.push(`${n.tipo} (${n.fileName}): <IBSCBSTot>/<gCBS>/<vCBS> não encontrado.`);
    }
    if (!find(n.infNFe, "total/vNFTot")) {
      erros.push(`${n.tipo} (${n.fileName}): <vNFTot> não encontrado.`);
    }
    for (const det of findAll(n.infNFe, "det")) {
      const gibscbs = find(det, "imposto/IBSCBS/gIBSCBS");
      if (!gibscbs) continue;
      const item = det.getAttribute("nItem");
      for (const caminho of ["vBC", "gCBS/pCBS", "gCBS/vCBS"]) {
        if (!find(gibscbs, caminho)) {
          erros.push(`${n.tipo} item ${item}: <${caminho}> ausente em <gIBSCBS>.`);
        }
      }
      if (!find(det, "vItem")) erros.push(`${n.tipo} item ${item}: <vItem> ausente.`);
    }
  }

  if (erros.length > 0) throw new Rtc2027BatchBlockedError(erros);

  return nf;
}

// ---------------------------------------------------------------------------
// 2. Remoção de PIS/COFINS
// ---------------------------------------------------------------------------
function removerPisCofins(n: Note): void {
  let totalRemovido = ZERO;
  let qtdTags = 0;

  for (const det of findAll(n.infNFe, "det")) {
    const imposto = find(det, "imposto");
    if (!imposto) continue;
    let removidoItem = ZERO;
    for (const nome of C.TAGS_PIS_COFINS.imposto) {
      for (const grupo of findAll(imposto, nome)) {
        for (const tag of ["vPIS", "vCOFINS"]) {
          for (const v of Array.from(grupo.getElementsByTagNameNS(NFE_NAMESPACE, tag))) {
            removidoItem = removidoItem.plus(dec(v));
          }
        }
        removeWithTail(grupo);
        qtdTags += 1;
      }
    }
    n.pisCofinsItem.set(det.getAttribute("nItem") ?? "", removidoItem);
    const vtot = find(imposto, "vTotTrib");
    if (vtot && !removidoItem.isZero()) {
      let novo = dec(vtot).minus(removidoItem);
      if (novo.isNegative()) {
        n.avisos.push(
          `Item ${det.getAttribute("nItem")}: vTotTrib ficaria negativo; ajustado para 0.00.`,
        );
        novo = ZERO;
      }
      setText(vtot, arred(novo));
    }
    totalRemovido = totalRemovido.plus(removidoItem);
  }

  const total = find(n.infNFe, "total");
  for (const paiNome of ["ICMSTot", "ISSQNtot", "retTrib"] as const) {
    const pai = find(total, paiNome);
    if (!pai) continue;
    for (const nome of C.TAGS_PIS_COFINS[paiNome]) {
      for (const el of findAll(pai, nome)) {
        removeWithTail(el);
        qtdTags += 1;
      }
    }
  }

  const vtotNf = find(n.infNFe, "total/ICMSTot/vTotTrib");
  if (vtotNf) {
    n.antes.set("vTotTrib", textOf(vtotNf));
    let novo = dec(vtotNf).minus(totalRemovido);
    if (novo.isNegative()) {
      n.avisos.push("vTotTrib do total ficaria negativo; ajustado para 0.00.");
      novo = ZERO;
    }
    setText(vtotNf, arred(novo));
    n.depois.set("vTotTrib", textOf(vtotNf));
  }

  n.antes.set("PIS+COFINS", arred(totalRemovido));
  n.depois.set("PIS+COFINS", "removido");
  n.log.push(
    `${qtdTags} tag(s)/grupo(s) de PIS/COFINS removidos (total abatido do vTotTrib: ${arred(totalRemovido)}).`,
  );

  // Segurança: avisa sobre qualquer tag remanescente que pareça PIS/COFINS
  const restantes = new Set<string>();
  for (const e of Array.from(n.infNFe.getElementsByTagName("*"))) {
    if (/PIS|COFINS/i.test(local(e))) restantes.add(local(e));
  }
  if (restantes.size > 0) {
    const nomes = [...restantes].sort().map((r) => `'${r}'`);
    n.avisos.push(
      `Tags remanescentes com PIS/COFINS no nome (NÃO removidas, verifique): [${nomes.join(", ")}]`,
    );
  }
}

// ---------------------------------------------------------------------------
// 3 e 4. Base IBS/CBS + IBS + CBS + vItem / vNFTot / vPag
// ---------------------------------------------------------------------------
/** Recalcula gIBSUF, gIBSMun ou gCBS do item com gRed (alíquota efetiva) e gDif (diferimento). */
function calcularGrupo(
  n: Note,
  item: string,
  grupo: Element,
  tagP: string,
  tagV: string,
  vbc: Dec,
  aliquotaNova?: Dec,
): [Dec, Dec] {
  const ctx = `${n.tipo} item ${item} <${local(grupo)}>`;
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
      `Item ${item} <${local(grupo)}>: redução de ${textOf(predEl).trim()}% aplicada (pAliqEfet = ${aliquota.toFixed(casas)}).`,
    );
  }

  const bruto = new Dec(arred(vbc.times(aliquota).div(100)));
  let vdif = ZERO;
  const gdif = find(grupo, "gDif");
  if (gdif) {
    vdif = new Dec(arred(bruto.times(dec(required(gdif, "pDif", ctx))).div(100)));
    setText(required(gdif, "vDif", ctx), vdif.toFixed(MONEY_PLACES));
    n.log.push(
      `Item ${item} <${local(grupo)}>: diferimento aplicado (vDif = ${vdif.toFixed(MONEY_PLACES)}).`,
    );
  }
  const valor = bruto.minus(vdif);
  setText(required(grupo, tagV, ctx), valor.toFixed(MONEY_PLACES));

  return [valor, vdif];
}

/**
 * NT 2026.008: vUnComLiq/vProdLiq no item e vProdLiqTot no total. Tira ICMS, FCP e DIFAL
 * (vICMSUFDest/vFCPUFDest), igual à base do IBS/CBS do emissor (`calcIbsCbsItemVBc`).
 */
function preencherValorLiquido(n: Note): void {
  let totalLiq = ZERO;
  for (const det of findAll(n.infNFe, "det")) {
    const prod = required(det, "prod", `${n.tipo} item ${det.getAttribute("nItem")}`);
    const liq = new Dec(
      arred(
        soma(prod, ["vProd"]).minus(
          soma(det, [
            "imposto/ICMS/*/vICMS",
            "imposto/ICMS/*/vFCP",
            "imposto/ICMSUFDest/vICMSUFDest",
            "imposto/ICMSUFDest/vFCPUFDest",
          ]),
        ),
      ),
    );
    const qcom = soma(prod, ["qCom"]);
    const unit = qcom.isZero() ? "0" : arred(liq.div(qcom), UNIT_PLACES);
    setText(garantir(n, prod, "vUnComLiq", ["vProd"]), unit);
    setText(garantir(n, prod, "vProdLiq", ["vProd", "vUnComLiq"]), liq.toFixed(MONEY_PLACES));
    totalLiq = totalLiq.plus(liq);
  }
  const el = garantir(n, required(n.infNFe, "total", n.fileName), "vProdLiqTot"); // W01a: 1º filho
  n.antes.set("vProdLiqTot", textOf(el));
  setText(el, arred(totalLiq));
  n.depois.set("vProdLiqTot", textOf(el));
}

/** vItem (regra VB01-10 da NT 2025.002): produto + acréscimos + ST + II + IPI + IBS/CBS. */
function valorItem(det: Element, vIbs: Dec, vCbs: Dec): string {
  const mais = soma(det, [
    "prod/vProd",
    "prod/vFrete",
    "prod/vSeg",
    "prod/vOutro",
    "imposto/ICMS/*/vICMSST",
    "imposto/ICMS/*/vFCPST",
    "imposto/II/vII",
    "imposto/IPI/IPITrib/vIPI",
    "impostoDevol/IPI/vIPIDevol",
  ]);
  let menos = soma(det, ["prod/vDesc"]);
  const icms = find(det, "imposto/ICMS/*");
  const deduz = find(icms, "indDeduzDeson");
  if (deduz && textOf(deduz).trim() === "1") menos = menos.plus(soma(icms, ["vICMSDeson"]));

  return arred(mais.minus(menos).plus(vIbs).plus(vCbs));
}

function recalcularIbsCbs(n: Note): void {
  const somas = {
    vBC: ZERO,
    vIBSUF: ZERO,
    vIBSMun: ZERO,
    vIBS: ZERO,
    vCBS: ZERO,
    difUF: ZERO,
    difMun: ZERO,
    difCBS: ZERO,
  };
  let vitemAntes = ZERO;
  let vitemDepois = ZERO;
  const pcbsAntes = new Set<string>();

  for (const det of findAll(n.infNFe, "det")) {
    const item = det.getAttribute("nItem") ?? "";
    const vitem = required(det, "vItem", `${n.tipo} item ${item}`);
    const gibscbs = find(det, "imposto/IBSCBS/gIBSCBS");
    if (!gibscbs) {
      n.avisos.push(`Item ${item}: sem grupo <gIBSCBS>; IBS/CBS não recalculados.`);
      vitemAntes = vitemAntes.plus(dec(vitem));
      setText(vitem, valorItem(det, ZERO, ZERO));
      vitemDepois = vitemDepois.plus(dec(vitem));
      continue;
    }

    // A vBC original vinha com PIS/COFINS deduzidos; como eles deixam de existir em 2027,
    // os valores removidos voltam a compor a base.
    const elVbc = required(gibscbs, "vBC", `${n.tipo} item ${item}`);
    const devolver = n.pisCofinsItem.get(item) ?? ZERO;
    if (!devolver.isZero()) {
      const novoVbc = arred(dec(elVbc).plus(devolver));
      n.log.push(
        `Item ${item}: vBC IBS/CBS ${textOf(elVbc)} + PIS/COFINS ${arred(devolver)} = ${novoVbc}.`,
      );
      setText(elVbc, novoVbc);
    }
    const vbc = dec(elVbc);
    somas.vBC = somas.vBC.plus(vbc);

    // IBS (UF + Município): alíquotas mantidas
    const ctx = `${n.tipo} item ${item}`;
    const [vUf, dUf] = calcularGrupo(
      n,
      item,
      required(gibscbs, "gIBSUF", ctx),
      "pIBSUF",
      "vIBSUF",
      vbc,
    );
    const [vMun, dMun] = calcularGrupo(
      n,
      item,
      required(gibscbs, "gIBSMun", ctx),
      "pIBSMun",
      "vIBSMun",
      vbc,
    );
    const vIbs = vUf.plus(vMun);
    setText(required(gibscbs, "vIBS", ctx), vIbs.toFixed(MONEY_PLACES));

    // CBS: alíquota da constante
    const gcbs = required(gibscbs, "gCBS", ctx);
    pcbsAntes.add(textOf(find(gcbs, "pCBS")));
    const [vCbs, dCbs] = calcularGrupo(n, item, gcbs, "pCBS", "vCBS", vbc, ALIQ_CBS);

    somas.vIBSUF = somas.vIBSUF.plus(vUf);
    somas.vIBSMun = somas.vIBSMun.plus(vMun);
    somas.vIBS = somas.vIBS.plus(vIbs);
    somas.vCBS = somas.vCBS.plus(vCbs);
    somas.difUF = somas.difUF.plus(dUf);
    somas.difMun = somas.difMun.plus(dMun);
    somas.difCBS = somas.difCBS.plus(dCbs);

    vitemAntes = vitemAntes.plus(dec(vitem));
    setText(vitem, valorItem(det, vIbs, vCbs));
    vitemDepois = vitemDepois.plus(dec(vitem));
  }

  // Totais <IBSCBSTot>
  const tot = required(n.infNFe, "total/IBSCBSTot", n.fileName);
  const camposTot: [string, string, keyof typeof somas][] = [
    ["vBCIBSCBS", "vBCIBSCBS", "vBC"],
    ["vIBSUF total", "gIBS/gIBSUF/vIBSUF", "vIBSUF"],
    ["vIBSMun total", "gIBS/gIBSMun/vIBSMun", "vIBSMun"],
    ["vIBS total", "gIBS/vIBS", "vIBS"],
    ["vCBS total", "gCBS/vCBS", "vCBS"],
  ];
  for (const [rotulo, caminho, chave] of camposTot) {
    const el = required(tot, caminho, n.fileName);
    n.antes.set(rotulo, textOf(el));
    setText(el, arred(somas[chave]));
    n.depois.set(rotulo, textOf(el));
  }
  for (const [caminho, chave] of [
    ["gIBS/gIBSUF/vDif", "difUF"],
    ["gIBS/gIBSMun/vDif", "difMun"],
    ["gCBS/vDif", "difCBS"],
  ] as const) {
    const el = find(tot, caminho);
    if (el && !somas[chave].isZero()) setText(el, arred(somas[chave]));
  }

  if (pcbsAntes.size > 0) {
    n.antes.set("pCBS", [...pcbsAntes].sort().join(", "));
    n.depois.set("pCBS", C.ALIQUOTA_CBS);
  }
  n.antes.set("Σ vItem", arred(vitemAntes));
  n.depois.set("Σ vItem", arred(vitemDepois));

  // W60-10: vNFTot = Σ vItem; o pagamento (único <detPag>) cobre o total da nota
  const totalNf = arred(vitemDepois);
  for (const [rotulo, caminho] of [
    ["vNFTot", "total/vNFTot"],
    ["vPag", "pag/detPag/vPag"],
  ] as const) {
    const el = required(n.infNFe, caminho, n.fileName);
    n.antes.set(rotulo, textOf(el));
    setText(el, totalNf);
    n.depois.set(rotulo, textOf(el));
  }

  if (find(n.infNFe, "det/imposto/IBSCBS/gIBSCBS/gTribRegular")) {
    n.avisos.push("Há grupo <gTribRegular>: suas alíquotas NÃO foram alteradas.");
  }
}

// ---------------------------------------------------------------------------
// 5. Regras exclusivas da Devolução
// ---------------------------------------------------------------------------
function ajustarDevolucao(n: Note): void {
  const natop = required(n.ide, "natOp", n.fileName);
  n.antes.set("natOp", textOf(natop));
  n.depois.set("natOp", C.NATOP_DEVOLUCAO);
  if (textOf(natop) !== C.NATOP_DEVOLUCAO) {
    n.log.push(`natOp alterada: '${clip(textOf(natop))}' -> '${C.NATOP_DEVOLUCAO}'.`);
    setText(natop, C.NATOP_DEVOLUCAO);
  }

  const fin = required(n.ide, "finNFe", n.fileName);
  n.antes.set("finNFe", textOf(fin));
  n.depois.set("finNFe", C.FIN_NFE_DEVOLUCAO);
  setText(fin, C.FIN_NFE_DEVOLUCAO);

  let tp = find(n.ide, "tpNFCredito");
  n.antes.set("tpNFCredito", tp ? textOf(tp) : "(inexistente)");
  if (!tp) {
    // Posição do schema: logo após <finNFe> (e após <tpNFDebito>, se existir), com a mesma
    // indentação (o lxml copia o "tail" do irmão anterior).
    const anterior = find(n.ide, "tpNFDebito") ?? fin;
    let next = anterior.nextSibling;
    let tail = "";
    while (next && isText(next)) {
      tail += next.nodeValue ?? "";
      next = next.nextSibling;
    }
    tp = n.ide.ownerDocument!.createElementNS(NFE_NAMESPACE, "tpNFCredito");
    n.ide.insertBefore(tp, next);
    if (tail) n.ide.insertBefore(n.ide.ownerDocument!.createTextNode(tail), next);
  }
  setText(tp, C.TP_NF_CREDITO_DEVOLUCAO);
  n.depois.set("tpNFCredito", textOf(tp));
}

// ---------------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------------
function serialize(n: Note): string {
  return n.declaration + new XMLSerializer().serializeToString(n.root);
}

function report(n: Note): ReportField[] {
  return [...n.antes].map(([campo, antes]) => ({
    campo,
    antes,
    depois: n.depois.get(campo) ?? "",
  }));
}

/**
 * Converte um lote de 4 XMLs já validados por `guardNfeXml`.
 * @throws {Rtc2027BatchBlockedError} Lote incompleto, com vínculo quebrado ou faltando campo obrigatório
 */
export function convertRtc2027Batch(files: GuardedXml[]): ConvertedNote[] {
  const nf = validarLote(files.map(carregar));
  for (const n of Object.values(nf)) {
    removerPisCofins(n);
    recalcularIbsCbs(n);
    preencherValorLiquido(n);
  }
  ajustarDevolucao(nf["Devolução"]);

  return NOTE_TYPES.map((tipo) => {
    const n = nf[tipo];

    return {
      tipo,
      chave: n.chave,
      fileName: n.fileName,
      convertedXml: serialize(n),
      campos: report(n),
      log: n.log,
      avisos: n.avisos,
    };
  });
}

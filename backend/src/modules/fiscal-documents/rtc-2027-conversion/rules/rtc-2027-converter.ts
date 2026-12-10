import type { Element } from "@xmldom/xmldom";
import * as C from "./rtc-2027.constants.js";
import {
  ALIQ_CBS,
  ALIQ_IBS_MUN,
  ALIQ_IBS_UF,
  arred,
  calcularGrupo,
  clip,
  dec,
  Dec,
  find,
  findAll,
  isText,
  local,
  MONEY_PLACES,
  normalizar,
  positionalChildren,
  removeWithTail,
  required,
  Rtc2027BatchBlockedError,
  setText,
  soma,
  textOf,
  UNIT_PLACES,
  ZERO,
  DOCUMENT_TYPES,
  report,
  serialize,
  type ConvertedNote,
  type Doc,
  type DocumentType,
} from "./rtc-2027-xml.js";
import { redateBatch } from "./rtc-2027-rekey.js";
import { carregarCte, converterCte, vincularCtes } from "./rtc-2027-cte-converter.js";
import { CTE_NAMESPACE, NFE_NAMESPACE, type GuardedXml } from "./xml-guard.js";

// Contrato público do conversor (service, DTO e testes importam daqui).
export {
  DOCUMENT_TYPES,
  Rtc2027BatchBlockedError,
  type ConvertedNote,
  type DocumentType,
  type ReportField,
} from "./rtc-2027-xml.js";

/**
 * Conversão de um lote (Remessa, Retorno, Venda, Devolução) de NF-e para o layout RTC 2027;
 * os CT-e opcionais ficam em `rtc-2027-cte-converter.ts`.
 * Porte 1:1 do `manipulador.py`: mesma ordem de regras, mesmos textos de relatório e o mesmo
 * tratamento de espaço em branco do lxml (`remove` leva o texto que segue a tag; `insert`
 * entra antes do irmão seguinte). A `<Signature>` e o protocolo não são tocados.
 *
 * shortcut: porta do script Python; vale até 01/01/2027, quando o XML já nasce no layout novo.
 */

const NFE_TYPES = ["Remessa", "Retorno", "Venda", "Devolução"] as const;
type NfeType = (typeof NFE_TYPES)[number];

type Note = Doc & {
  infNFe: Element;
  ide: Element;
  chave: string;
  tipo: NfeType | "?";
  natOp: string;
  cfop: string;
  refNFe: string[];
  dfeRef: string[];
  pisCofinsItem: Map<string, Dec>;
};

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

function classificar(n: Note): NfeType | "?" {
  const nat = normalizar(n.natOp);
  if (C.NATOP_CHAVES_DEVOLUCAO.some((k) => nat.includes(k))) return "Devolução";

  const emRemessa = C.CFOPS_REMESSA.includes(n.cfop);
  const emRetorno = C.CFOPS_RETORNO.includes(n.cfop);
  if (emRemessa && emRetorno) return n.refNFe.length > 0 ? "Retorno" : "Remessa";
  if (emRemessa) return "Remessa";
  if (emRetorno) return "Retorno";
  // CFOP de devolução antes da natOp de venda: "Retorno de venda..." com CFOP 2201 é devolução.
  if (C.CFOPS_DEVOLUCAO.includes(n.cfop)) return "Devolução";
  if (C.NATOP_CHAVES_VENDA.some((k) => nat.includes(k))) return "Venda";
  if (C.CFOPS_VENDA.includes(n.cfop)) return "Venda";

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
/** Ordem da cadeia: cada nota vem depois da que ela referencia (Remessa, Retorno, Remessa, ..., Venda, Devolução). */
function ordenarCadeia(notas: Note[]): Note[] {
  const porChave = new Map(notas.map((n) => [n.chave, n]));
  const depth = new Map<string, number>();
  const visit = (n: Note, trail: Set<string>): number => {
    const known = depth.get(n.chave);
    if (known !== undefined) return known;
    if (trail.has(n.chave)) return 0; // referência circular: não trava a ordenação
    trail.add(n.chave);
    const pais = [...n.refNFe, ...n.dfeRef].map((r) => porChave.get(r)).filter((p) => p && p !== n);
    const d = pais.length ? 1 + Math.max(...pais.map((p) => visit(p!, trail))) : 0;
    depth.set(n.chave, d);

    return d;
  };
  notas.forEach((n) => visit(n, new Set()));

  return [...notas].sort(
    (a, b) =>
      depth.get(a.chave)! - depth.get(b.chave)! ||
      NFE_TYPES.indexOf(a.tipo as NfeType) - NFE_TYPES.indexOf(b.tipo as NfeType),
  );
}

function validarLote(notas: Note[]): Note[] {
  const erros: string[] = [];
  const porTipo = new Map<NfeType, Note[]>(NFE_TYPES.map((t) => [t, []]));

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

  if (notas.length < NFE_TYPES.length) {
    erros.push(`O lote deve ter ao menos 4 NF-e, mas tem ${notas.length}.`);
  }
  for (const [tipo, lista] of porTipo) {
    if (lista.length === 0) erros.push(`Nota de ${tipo} AUSENTE.`);
    // A cadeia pode ter várias idas e vindas de depósito (Remessa/Retorno); a venda e a devolução são únicas.
    else if (lista.length > 1 && (tipo === "Venda" || tipo === "Devolução")) {
      erros.push(`Mais de uma nota de ${tipo}: ${lista.map((x) => x.fileName).join(", ")}.`);
    }
  }
  if (erros.length > 0) throw new Rtc2027BatchBlockedError(erros);

  const venda = porTipo.get("Venda")![0];
  const devolucao = porTipo.get("Devolução")![0];
  const chaves = (tipo: NfeType) => new Set(porTipo.get(tipo)!.map((x) => x.chave));
  const quebrado = (n: Note, destino: string, refs: string[], tag: string) => {
    const encontrado = refs.length
      ? `[${refs.map((r) => `'${clip(r)}'`).join(", ")}]`
      : "nenhuma referência";
    erros.push(
      `Vínculo quebrado: ${n.tipo} (${n.chave}) não referencia ${destino} do lote em ${tag}. ` +
        `Encontrado: ${encontrado}.`,
    );
  };
  for (const n of porTipo.get("Retorno")!) {
    if (!n.refNFe.some((r) => chaves("Remessa").has(r)))
      quebrado(n, "uma Remessa", n.refNFe, "<refNFe>");
  }
  if (!venda.refNFe.some((r) => chaves("Retorno").has(r))) {
    quebrado(venda, "um Retorno", venda.refNFe, "<refNFe>");
  }
  // O vínculo vem em <DFeReferenciado>/<chaveAcesso> ou, em quem emite só com <NFref>, em <refNFe>.
  if (!devolucao.dfeRef.includes(venda.chave) && !devolucao.refNFe.includes(venda.chave)) {
    quebrado(
      devolucao,
      "a Venda",
      [...devolucao.dfeRef, ...devolucao.refNFe],
      "<DFeReferenciado>/<chaveAcesso> ou <NFref>/<refNFe>",
    );
  }

  const nf = ordenarCadeia(notas);
  for (const n of nf) criarTagsAusentes(n);

  for (const n of nf) {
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
  const pibsAntes = { uf: new Set<string>(), mun: new Set<string>() };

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

    // IBS em 2027: 0,05% UF + 0,05% Município (arts. 343/344 da LC 214/2025)
    const ctx = `${n.tipo} item ${item}`;
    const guf = required(gibscbs, "gIBSUF", ctx);
    const gmun = required(gibscbs, "gIBSMun", ctx);
    pibsAntes.uf.add(textOf(find(guf, "pIBSUF")));
    pibsAntes.mun.add(textOf(find(gmun, "pIBSMun")));
    const [vUf, dUf] = calcularGrupo(n, `Item ${item}`, guf, "pIBSUF", "vIBSUF", vbc, ALIQ_IBS_UF);
    const [vMun, dMun] = calcularGrupo(
      n,
      `Item ${item}`,
      gmun,
      "pIBSMun",
      "vIBSMun",
      vbc,
      ALIQ_IBS_MUN,
    );
    const vIbs = vUf.plus(vMun);
    setText(required(gibscbs, "vIBS", ctx), vIbs.toFixed(MONEY_PLACES));

    // CBS: alíquota da constante
    const gcbs = required(gibscbs, "gCBS", ctx);
    pcbsAntes.add(textOf(find(gcbs, "pCBS")));
    const [vCbs, dCbs] = calcularGrupo(n, `Item ${item}`, gcbs, "pCBS", "vCBS", vbc, ALIQ_CBS);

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

  if (pibsAntes.uf.size > 0) {
    n.antes.set("pIBSUF", [...pibsAntes.uf].sort().join(", "));
    n.depois.set("pIBSUF", C.ALIQUOTA_IBS_UF_2027);
    n.antes.set("pIBSMun", [...pibsAntes.mun].sort().join(", "));
    n.depois.set("pIBSMun", C.ALIQUOTA_IBS_MUN_2027);
  }
  if (pcbsAntes.size > 0) {
    n.antes.set("pCBS", [...pcbsAntes].sort().join(", "));
    n.depois.set("pCBS", C.ALIQUOTA_CBS);
  }
  n.antes.set("Σ vItem", arred(vitemAntes));
  n.depois.set("Σ vItem", arred(vitemDepois));

  // W60-10: vNFTot = Σ vItem
  const totalNf = arred(vitemDepois);
  const vNFTot = required(n.infNFe, "total/vNFTot", n.fileName);
  n.antes.set("vNFTot", textOf(vNFTot));
  setText(vNFTot, totalNf);
  n.depois.set("vNFTot", totalNf);
  ajustarPagamento(n, new Dec(totalNf));

  if (find(n.infNFe, "det/imposto/IBSCBS/gIBSCBS/gTribRegular")) {
    n.avisos.push("Há grupo <gTribRegular>: suas alíquotas NÃO foram alteradas.");
  }
}

/**
 * Σ vPag − vTroco = vNFTot. Com vários <detPag> (Amazon: cartão + vale, por exemplo), os outros
 * ficam como vieram e o de maior valor absorve a diferença. tPag 90 é "sem pagamento": não muda.
 */
function ajustarPagamento(n: Note, totalNf: Dec): void {
  const pagos = findAll(n.infNFe, "pag/detPag").filter(
    (d) => textOf(find(d, "tPag")).trim() !== "90",
  );
  if (pagos.length === 0) return;

  const maior = pagos.reduce((a, b) => (soma(b, ["vPag"]).gt(soma(a, ["vPag"])) ? b : a));
  const outros = pagos.filter((d) => d !== maior).reduce((s, d) => s.plus(soma(d, ["vPag"])), ZERO);
  const novo = totalNf.plus(soma(n.infNFe, ["pag/vTroco"])).minus(outros);
  const vPag = required(maior, "vPag", n.fileName);
  n.antes.set("vPag", textOf(vPag));
  if (novo.isNegative()) {
    n.avisos.push(`Os outros <detPag> já passam do total ${arred(totalNf)}; vPag mantido.`);
  } else {
    setText(vPag, arred(novo));
    if (pagos.length > 1)
      n.log.push(`${pagos.length} <detPag>: diferença lançada no de maior valor.`);
  }
  n.depois.set("vPag", textOf(vPag));
}

// ---------------------------------------------------------------------------
// 5. Regras exclusivas da Devolução
// ---------------------------------------------------------------------------
function ajustarDevolucao(n: Note): void {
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
function toConverted(n: Doc & { chave: string }): ConvertedNote {
  return {
    tipo: n.tipo as DocumentType,
    chave: n.chave,
    fileName: n.fileName,
    convertedXml: serialize(n),
    campos: report(n),
    log: n.log,
    avisos: n.avisos,
  };
}

/**
 * Converte um lote já validado por `guardNfeXml`: as NF-e da cadeia (no mínimo Remessa, Retorno, Venda e Devolução) e, opcionais, o CT-e da
 * Remessa e o da Venda. Devolve na ordem de `DOCUMENT_TYPES`.
 * Com `issuedAt`, a cadeia também é redatada (data de emissão e chave de acesso, ver
 * `rtc-2027-rekey.ts`); sem ele, só as regras do manipulador Python (golden).
 * @throws {Rtc2027BatchBlockedError} Lote incompleto, com vínculo quebrado ou faltando campo obrigatório
 */
export function convertRtc2027Batch(files: GuardedXml[], issuedAt?: Date): ConvertedNote[] {
  const isCte = (f: GuardedXml) => f.document.documentElement?.namespaceURI === CTE_NAMESPACE;
  const nf = validarLote(files.filter((f) => !isCte(f)).map(carregar));
  const ctes = vincularCtes(files.filter(isCte).map(carregarCte), {
    Remessa: nf.filter((n) => n.tipo === "Remessa").map((n) => n.chave),
    Venda: nf.find((n) => n.tipo === "Venda")!.chave,
  });

  if (issuedAt) redateBatch([...nf, ...ctes], issuedAt);

  for (const n of nf) {
    removerPisCofins(n);
    recalcularIbsCbs(n);
    preencherValorLiquido(n);
  }
  ajustarDevolucao(nf.find((n) => n.tipo === "Devolução")!);
  ctes.forEach(converterCte);

  const docs: (Doc & { chave: string })[] = [...nf, ...ctes];

  return DOCUMENT_TYPES.flatMap((tipo) => docs.filter((d) => d.tipo === tipo).map(toConverted));
}

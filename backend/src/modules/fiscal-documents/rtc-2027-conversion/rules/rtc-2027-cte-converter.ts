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
  find,
  findAll,
  isText,
  MONEY_PLACES,
  required,
  Rtc2027BatchBlockedError,
  setText,
  soma,
  textOf,
  ZERO,
  type Doc,
} from "./rtc-2027-xml.js";
import { CTE_NAMESPACE, type GuardedXml } from "./xml-guard.js";

/**
 * CT-e opcionais do lote RTC 2027 (frete da Remessa e da Venda). Espelha a regra da NF-e:
 * PIS/COFINS deixam de existir e voltam para a base do IBS/CBS (vBC = vTPrest − ICMS − DIFAL),
 * pCBS vai para a alíquota de 2027, o IBS se divide em 0,05% UF + 0,05% Município,
 * vTPrestLiq (NT 2026.004) recebe o valor sem tributos e vTotDFe = vTPrest + vIBS + vCBS.
 * A assinatura e o protocolo não são tocados.
 *
 * shortcut: vale até 01/01/2027, quando o CT-e já nasce no layout novo.
 */

type CteType = "CT-e Remessa" | "CT-e Venda";

export type CteNote = Doc & {
  infCte: Element;
  chave: string;
  tipo: CteType | "?";
  /** Chaves de NF-e em <infDoc>/<infNFe>/<chave>. */
  refs: string[];
};

/** ICMS próprio (qualquer CST) e DIFAL do frete: saem da base, como na NF-e. */
const DEDUCOES_BASE = [
  "ICMS/*/vICMS",
  "ICMS/*/vICMSOutraUF",
  "ICMSUFFim/vICMSUFFim",
  "ICMSUFFim/vFCPUFFim",
];
const CAMPOS_OBRIGATORIOS = [
  "vPrest/vTPrest",
  "imp/IBSCBS/gIBSCBS/vBC",
  "imp/IBSCBS/gIBSCBS/gIBSUF/pIBSUF",
  "imp/IBSCBS/gIBSCBS/gIBSUF/vIBSUF",
  "imp/IBSCBS/gIBSCBS/gIBSMun/pIBSMun",
  "imp/IBSCBS/gIBSCBS/gIBSMun/vIBSMun",
  "imp/IBSCBS/gIBSCBS/vIBS",
  "imp/IBSCBS/gIBSCBS/gCBS/pCBS",
  "imp/IBSCBS/gIBSCBS/gCBS/vCBS",
  "imp/vTotDFe",
];
const PRESTACAO = "Prestação";

export function carregarCte(xml: GuardedXml): CteNote {
  const infCte = xml.document.getElementsByTagNameNS(CTE_NAMESPACE, "infCte")[0];

  return {
    fileName: xml.fileName,
    declaration: xml.declaration,
    root: xml.document.documentElement!,
    infCte,
    chave: (infCte.getAttribute("Id") ?? "").replace(/^CTe/, ""),
    tipo: "?",
    refs: findAll(infCte, "infCTeNorm/infDoc/infNFe/chave")
      .map((e) => textOf(e).trim())
      .filter(Boolean),
    antes: new Map(),
    depois: new Map(),
    log: [],
    avisos: [],
  };
}

/**
 * Classifica cada CT-e pela NF-e que ele transporta e confere os campos que o cálculo usa.
 * @throws {Rtc2027BatchBlockedError} CT-e sem vínculo com a Remessa/Venda, repetido ou incompleto
 */
export function vincularCtes(
  ctes: CteNote[],
  chaves: { Remessa: string[]; Venda: string },
): CteNote[] {
  const erros: string[] = [];

  for (const n of ctes) {
    const remessa = n.refs.some((r) => chaves.Remessa.includes(r));
    const venda = n.refs.includes(chaves.Venda);
    if (remessa && venda) {
      erros.push(`${n.fileName}: o CT-e referencia a Remessa e a Venda ao mesmo tempo.`);
    } else if (remessa || venda) {
      n.tipo = remessa ? "CT-e Remessa" : "CT-e Venda";
    } else {
      const encontrado = n.refs.length
        ? `[${n.refs.map((r) => `'${clip(r)}'`).join(", ")}]`
        : "nenhuma referência";
      erros.push(
        `Vínculo quebrado: CT-e ${n.fileName} (${n.chave}) não referencia a Remessa ` +
          `(${chaves.Remessa.join(", ")}) nem a Venda (${chaves.Venda}) em <infDoc>/<infNFe>/<chave>. ` +
          `Encontrado: ${encontrado}.`,
      );
    }

    for (const caminho of CAMPOS_OBRIGATORIOS) {
      if (!find(n.infCte, caminho)) erros.push(`${n.fileName}: <${caminho}> não encontrado.`);
    }
  }

  const vendas = ctes.filter((n) => n.tipo === "CT-e Venda");
  if (vendas.length > 1) {
    erros.push(`Mais de um CT-e Venda: ${vendas.map((n) => n.fileName).join(", ")}.`);
  }
  // Cada Remessa da cadeia tem no máximo um CT-e.
  for (const chave of chaves.Remessa) {
    const lista = ctes.filter((n) => n.tipo === "CT-e Remessa" && n.refs.includes(chave));
    if (lista.length > 1) {
      erros.push(`Mais de um CT-e Remessa: ${lista.map((n) => n.fileName).join(", ")}.`);
    }
  }
  if (erros.length > 0) throw new Rtc2027BatchBlockedError(erros);

  return ctes;
}

export function converterCte(n: CteNote): void {
  const imp = required(n.infCte, "imp", n.fileName);
  const gibscbs = required(imp, "IBSCBS/gIBSCBS", n.fileName);
  const vtprest = dec(required(n.infCte, "vPrest/vTPrest", n.fileName));
  const deducoes = soma(imp, DEDUCOES_BASE);

  let base = vtprest.minus(deducoes);
  if (base.isNegative()) {
    n.avisos.push("vBC IBS/CBS ficaria negativa; ajustada para 0.00.");
    base = ZERO;
  }
  const elVbc = required(gibscbs, "vBC", n.fileName);
  n.antes.set("vBC IBS/CBS", textOf(elVbc));
  setText(elVbc, arred(base));
  n.depois.set("vBC IBS/CBS", textOf(elVbc));
  n.log.push(
    `vBC IBS/CBS = vTPrest ${arred(vtprest)} − ICMS/DIFAL ${arred(deducoes)} = ${textOf(elVbc)} ` +
      "(PIS/COFINS deixam de ser deduzidos).",
  );
  preencherValorLiquido(n, textOf(elVbc));

  const vbc = dec(elVbc);
  const gUf = required(gibscbs, "gIBSUF", n.fileName);
  const gMun = required(gibscbs, "gIBSMun", n.fileName);
  n.antes.set("pIBSUF", textOf(find(gUf, "pIBSUF")));
  n.antes.set("pIBSMun", textOf(find(gMun, "pIBSMun")));
  const [vUf] = calcularGrupo(n, PRESTACAO, gUf, "pIBSUF", "vIBSUF", vbc, ALIQ_IBS_UF);
  const [vMun] = calcularGrupo(n, PRESTACAO, gMun, "pIBSMun", "vIBSMun", vbc, ALIQ_IBS_MUN);
  n.depois.set("pIBSUF", textOf(find(gUf, "pIBSUF")));
  n.depois.set("pIBSMun", textOf(find(gMun, "pIBSMun")));
  const vIbs = vUf.plus(vMun);
  const elVibs = required(gibscbs, "vIBS", n.fileName);
  n.antes.set("vIBS", textOf(elVibs));
  setText(elVibs, vIbs.toFixed(MONEY_PLACES));
  n.depois.set("vIBS", textOf(elVibs));

  const gcbs = required(gibscbs, "gCBS", n.fileName);
  n.antes.set("pCBS", textOf(find(gcbs, "pCBS")));
  n.antes.set("vCBS", textOf(find(gcbs, "vCBS")));
  const [vCbs] = calcularGrupo(n, PRESTACAO, gcbs, "pCBS", "vCBS", vbc, ALIQ_CBS);
  n.depois.set("pCBS", C.ALIQUOTA_CBS);
  n.depois.set("vCBS", textOf(find(gcbs, "vCBS")));

  const elTot = required(imp, "vTotDFe", n.fileName);
  n.antes.set("vTotDFe", textOf(elTot));
  setText(elTot, arred(vtprest.plus(vIbs).plus(vCbs)));
  n.depois.set("vTotDFe", textOf(elTot));
  n.log.push(`vTotDFe = vTPrest + vIBS + vCBS = ${textOf(elTot)}.`);
}

/**
 * vTPrestLiq (NT 2026.004): valor da prestação sem tributos, igual à base do IBS/CBS, como o
 * vProdLiq da NF-e. Opcional no schema; criado logo após <vTPrest> com a mesma indentação.
 */
function preencherValorLiquido(n: CteNote, valor: string): void {
  const vtprest = required(n.infCte, "vPrest/vTPrest", n.fileName);
  const vprest = vtprest.parentNode as Element;
  let liq = find(vprest, "vTPrestLiq");
  n.antes.set("vTPrestLiq", liq ? textOf(liq) : "(inexistente)");
  if (!liq) {
    let next = vtprest.nextSibling;
    let tail = "";
    while (next && isText(next)) {
      tail += next.nodeValue ?? "";
      next = next.nextSibling;
    }
    liq = vprest.ownerDocument!.createElementNS(vprest.namespaceURI, "vTPrestLiq");
    vprest.insertBefore(liq, next);
    if (tail) vprest.insertBefore(vprest.ownerDocument!.createTextNode(tail), next);
  }
  setText(liq, valor);
  n.depois.set("vTPrestLiq", valor);
}

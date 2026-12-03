/**
 * Regras fiscais da conversão RTC 2027 (porte de `constantes.py` do manipulador Python).
 * Temporário: a conversão encerra em 01/01/2027, quando o XML já nasce no layout novo.
 * Para remover a feature: `docs/fiscal/rtc-2027-conversao-remocao.md`.
 */

/** A partir deste instante o upload é recusado (410); histórico e download continuam. */
export const RTC_2027_CONVERSION_DEADLINE = new Date("2027-01-01T00:00:00-03:00");

export const RTC_2027_NT_VERSION = "NT 2025.002 v1.50 + NT 2026.008 v1.01";

export const ALIQUOTA_CBS = "8.8";
/** IBS em 2027 e 2028: 0,05% UF + 0,05% Município (arts. 343/344 da LC 214/2025; NT CT-e 2026.004, regras 316/321). */
export const ALIQUOTA_IBS_UF_2027 = "0.05";
export const ALIQUOTA_IBS_MUN_2027 = "0.05";

export const NATOP_DEVOLUCAO = "Retorno de mercadoria não entregue";
export const FIN_NFE_DEVOLUCAO = "5";
export const TP_NF_CREDITO_DEVOLUCAO = "03";

/** Comparadas em maiúsculas e sem acentos. */
export const NATOP_CHAVES_DEVOLUCAO = ["DEVOLUCAO", "DEVOL", "RETORNO DE MERCADORIA NAO ENTREGUE"];
export const NATOP_CHAVES_VENDA = ["VENDA"];

/**
 * Um CFOP em Remessa e Retorno (5949): a nota com <refNFe> é Retorno; sem, Remessa.
 * 5905/6905 e 1906/2906/1907/2907: remessa e retorno (físico ou simbólico) de depósito (Full).
 */
export const CFOPS_REMESSA = ["5949", "6949", "5915", "6915", "5905", "6905"];
export const CFOPS_RETORNO = ["1949", "2949", "5949", "1906", "2906", "1907", "2907"];
export const CFOPS_VENDA = ["5102", "6102"];
export const CFOPS_DEVOLUCAO = ["1202", "2202"];

/** Tags de PIS/COFINS removidas (pai -> filhos). */
export const TAGS_PIS_COFINS = {
  imposto: ["PIS", "PISST", "COFINS", "COFINSST"],
  ICMSTot: ["vPIS", "vCOFINS"],
  ISSQNtot: ["vPIS", "vCOFINS"],
  retTrib: ["vRetPIS", "vRetCOFINS"],
} as const;

import { DOMParser, type Document, type Element } from "@xmldom/xmldom";

export const NFE_NAMESPACE = "http://www.portalfiscal.inf.br/nfe";
export const CTE_NAMESPACE = "http://www.portalfiscal.inf.br/cte";

/** Raízes aceitas e o elemento que carrega a chave (`Id` = prefixo + 44 dígitos). */
const DOCUMENTS = [
  { namespace: NFE_NAMESPACE, roots: ["nfeProc", "NFe"], inf: "infNFe", prefix: "NFe" },
  { namespace: CTE_NAMESPACE, roots: ["cteProc", "CTe"], inf: "infCte", prefix: "CTe" },
] as const;

/** Teto da SEFAZ para a mensagem da NF-e/CT-e; barra arquivo inflado antes do parse. */
export const MAX_XML_BYTES = 500 * 1024;
const MAX_ELEMENTS = 50_000;
const MAX_DEPTH = 64;
const CHAVE_LENGTH = 44;
/** nfeProc, NFe e Signature declaram namespace; mais que isso é suspeito. */
const MAX_XMLNS = 16;
/** Tag (nome + atributos) maior que isso não existe na NF-e. */
const MAX_TAG_CHARS = 4096;

/** Arquivo recusado pela barreira de segurança/forma (vira 400 na rota). */
export class UnsafeXmlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeXmlError";
  }
}

export type GuardedXml = {
  fileName: string;
  /** Declaração XML original (com BOM e quebra de linha), reaproveitada na saída. */
  declaration: string;
  document: Document;
};

// Estrita: s\u00F3 version/encoding/standalone. `<?xml-stylesheet ...?>` n\u00E3o casa e cai na recusa de PI.
const DECLARATION_RE =
  /^(\uFEFF?[ \t\r\n]*<\?xml\s+version\s*=\s*["']1\.[01]["'](?:\s+encoding\s*=\s*["'][A-Za-z0-9._-]+["'])?(?:\s+standalone\s*=\s*["'](?:yes|no)["'])?\s*\?>[ \t\r\n]*)/;
const ENCODING_RE = /encoding\s*=\s*["']([^"']+)["']/i;
const DEFAULT_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';

/**
 * Barreira de entrada do XML enviado pelo usuário. Roda ANTES do parser e recusa tudo que
 * uma NF-e ou CT-e legítimo não tem: DTD/entidades (XXE, billion laughs), instruções de processamento,
 * encoding diferente de UTF-8, tamanho excessivo, aninhamento patológico e raiz fora da NF-e/CT-e.
 */
export function guardNfeXml(fileName: string, bytes: Uint8Array): GuardedXml {
  const fail = (motivo: string): never => {
    throw new UnsafeXmlError(`${fileName}: ${motivo}`);
  };

  if (bytes.byteLength === 0) fail("arquivo vazio");
  if (bytes.byteLength > MAX_XML_BYTES) fail("arquivo maior que 500 KB");

  let text = "";
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    fail("o arquivo não está em UTF-8");
  }

  if (/<!DOCTYPE|<!ENTITY|<!ATTLIST|<!ELEMENT|<!NOTATION/i.test(text)) {
    fail("declarações DOCTYPE/ENTITY não são permitidas");
  }

  const declarationMatch = DECLARATION_RE.exec(text);
  const declaration = declarationMatch?.[1] ?? DEFAULT_DECLARATION;
  const encoding = declarationMatch ? ENCODING_RE.exec(declarationMatch[1])?.[1] : undefined;
  if (encoding && encoding.toUpperCase() !== "UTF-8") fail(`encoding ${encoding} não suportado`);

  const body = declarationMatch
    ? text.slice(declarationMatch[1].length)
    : text.replace(/^\uFEFF/, "");
  if (body.includes("<?")) fail("instruções de processamento não são permitidas");

  // O parse do xmldom é quadrático em atributos e namespaces por tag: barra antes de montar o DOM.
  // `[^<>]` faz cada caractere ser visto no máximo uma vez (sem backtracking quadrático).
  if (new RegExp(`<[^<>]{${MAX_TAG_CHARS}}`).test(body)) fail("tag grande demais");
  if ((body.match(/xmlns/g)?.length ?? 0) > MAX_XMLNS) fail("namespaces demais");
  if ((body.match(/</g)?.length ?? 0) > 2 * MAX_ELEMENTS) fail("XML com elementos demais");

  let document: Document | undefined;
  try {
    document = new DOMParser({
      onError: (level, message) => {
        throw new Error(`${level}: ${message}`);
      },
    }).parseFromString(body, "text/xml");
  } catch {
    fail("XML malformado");
  }

  const root = document?.documentElement;
  if (!document || !root) return fail("XML sem elemento raiz");
  const doc = DOCUMENTS.find(
    (d) =>
      root.namespaceURI === d.namespace &&
      (d.roots as readonly string[]).includes(root.localName ?? ""),
  );
  if (!doc) {
    return fail(
      "o arquivo não é uma NF-e nem um CT-e (raiz nfeProc/NFe ou cteProc/CTe no namespace oficial)",
    );
  }

  assertTreeLimits(root, fail);

  const inf = document.getElementsByTagNameNS(doc.namespace, doc.inf)[0];
  const chave = (inf?.getAttribute("Id") ?? "").replace(new RegExp(`^${doc.prefix}`), "");
  if (!new RegExp(`^\\d{${CHAVE_LENGTH}}$`).test(chave)) {
    fail(`<${doc.inf}> sem Id de 44 dígitos`);
  }

  return { fileName, declaration, document };
}

/** Profundidade e quantidade de elementos, sem recursão (aninhamento hostil estouraria a pilha). */
function assertTreeLimits(root: Element, fail: (motivo: string) => never): void {
  let elements = 0;
  const stack: { el: Element; depth: number }[] = [{ el: root, depth: 1 }];

  while (stack.length > 0) {
    const { el, depth } = stack.pop()!;
    elements += 1;
    if (elements > MAX_ELEMENTS) fail("XML com elementos demais");
    if (depth > MAX_DEPTH) fail("XML aninhado demais");

    for (let child = el.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === child.ELEMENT_NODE) {
        stack.push({ el: child as Element, depth: depth + 1 });
      }
    }
  }
}

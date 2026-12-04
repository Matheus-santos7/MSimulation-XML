/** Tipos alinhados à API `/api/*` (dados vindos do Prisma). */
import type { MarketplaceCode } from "./marketplaces";

export type FiscalStatus =
  | "AUTORIZADA"
  | "PENDENTE"
  | "REJEITADA"
  | "CANCELADA"
  | "DENEGADA";

export type EnvironmentType = "HOMOLOGACAO" | "PRODUCAO";

export type TenantDto = {
  id: string;
  razaoSocial: string;
  nomeFantasia: string;
  cnpj: string;
  ie: string;
  iest?: string;
  crt: number;
  logradouro: string;
  numero: string;
  complemento?: string;
  bairro: string;
  codigoMunicipio: string;
  municipio: string;
  uf: string;
  cep: string;
  codigoPais: number;
  nomePais: string;
  telefone?: string;
  ambiente: EnvironmentType;
  emitenteFiscalPrincipal?: boolean;
  emitenteFiscalMatriz?: boolean;
  emitenteRemessaId?: string | null;
  emitenteTransferenciaId?: string | null;
  filiais?: TenantFilialDto[];
};

export type TenantInput = {
  razaoSocial: string;
  nomeFantasia: string;
  cnpj: string;
  ie: string;
  iest?: string;
  crt: number;
  logradouro: string;
  numero: string;
  complemento?: string;
  bairro: string;
  codigoMunicipio: string;
  municipio: string;
  uf: string;
  cep: string;
  codigoPais?: number;
  nomePais?: string;
  telefone?: string;
  ambiente: EnvironmentType;
  emitenteFiscalPrincipal?: boolean;
  emitenteFiscalMatriz?: boolean;
};

export type TenantFilialDto = {
  id: string;
  tenantId: string;
  razaoSocial: string;
  nomeFantasia: string;
  cnpj: string;
  ie: string;
  crt: number;
  logradouro: string;
  numero: string;
  complemento?: string;
  bairro: string;
  codigoMunicipio: string;
  municipio: string;
  uf: string;
  cep: string;
  telefone?: string;
  serieRemessa: number;
  serieTransferencia?: number;
  unidadeLogisticaPadraoId?: string;
  createdAt: string;
  updatedAt: string;
};

export type TenantFilialInput = Omit<
  TenantFilialDto,
  "id" | "tenantId" | "createdAt" | "updatedAt"
>;

export type TenantFiscalRolesInput = {
  emitenteRemessaId?: string | null;
  emitenteTransferenciaId?: string | null;
};

export type UserDto = {
  id: string;
  tenantId: string;
  email: string;
  name?: string;
  role?: "ADMIN" | "MEMBER" | "RTC_2027";
  createdAt: string;
  updatedAt: string;
};

export type UserInput = {
  email: string;
  name?: string;
  password: string;
  /** Login comum ou exclusivo da Conversão RTC 2027. */
  role?: "MEMBER" | "RTC_2027";
};

export type UserUpdateInput = {
  email?: string;
  name?: string;
  password?: string;
};

export type CnpjLookupDto = {
  razaoSocial: string;
  nomeFantasia: string;
  cnpj: string;
  logradouro: string;
  numero: string;
  complemento?: string;
  bairro: string;
  municipio: string;
  codigoMunicipio: string;
  uf: string;
  cep: string;
  telefone?: string;
  crt: number;
};

export type CepLookupDto = {
  cep: string;
  logradouro: string;
  bairro: string;
  municipio: string;
  codigoMunicipio?: string;
  uf: string;
};

/** Endereço do destinatário — bloco NF-e `<enderDest>` */
export type DestinatarioEnderecoDto = {
  logradouro: string;
  numero: string;
  complemento?: string;
  bairro: string;
  codigoMunicipio: string;
  municipio: string;
  uf: string;
  cep: string;
  codigoPais: number;
  nomePais: string;
  telefone?: string;
};

export type DestinatarioDto = {
  nome: string;
  doc: string;
  uf: string;
  docTipo: "CPF" | "CNPJ";
  indIEDest: number;
  endereco: DestinatarioEnderecoDto;
};

export type CompradorCheckoutInput = {
  cpf: string;
  nome: string;
  logradouro: string;
  numero: string;
  complemento?: string;
  bairro: string;
  codigoMunicipio: string;
  municipio: string;
  uf: string;
  cep: string;
  telefone?: string;
  codigoPais?: number;
  nomePais?: string;
  indIEDest?: number;
  /** Inscrição estadual — obrigatória quando indIEDest=1. */
  ie?: string;
};

export type PedidoItemCheckoutInput = {
  productId: string;
  quantidade: number;
  desconto?: number;
  xPed?: string;
};

export type PedidoCheckoutInput = {
  /** Marketplace que vai faturar o pedido. */
  marketplace: MarketplaceCode;
  items: PedidoItemCheckoutInput[];
  comprador: CompradorCheckoutInput;
  pedidoMl?: string;
  freteConsumidor?: number;
  freteSeller?: number;
};

export type PedidoItemDto = {
  id: string;
  productId: string;
  quantidade: number;
  desconto: number;
  xPed?: string;
  valorTotalLinha: number;
  product: { id: string; sku: string; nome: string; preco: number };
};

export type PedidoDto = {
  id: string;
  tenantId: string;
  status: "RASCUNHO" | "FATURADO";
  marketplace: MarketplaceCode;
  /** Id do pedido no marketplace (pack id no ML). */
  pedidoMl?: string;
  items: PedidoItemDto[];
  freteConsumidor: number;
  freteSeller: number;
  comprador: CompradorCheckoutInput;
  valorTotal: number;
  nfe?: { chave: string; numero: number; serie: number; status: string };
  createdAt: string;
  updatedAt: string;
  editavel: boolean;
  excluivel: boolean;
};

export type PedidoFaturarResult = {
  pedido: PedidoDto;
  nfe: NFeDto;
};

/** Linha de produto em NF-e de remessa (multi-item). */
export type NFeItemDto = {
  id: string;
  productId: string;
  numeroItem: number;
  quantidade: number;
  valor: number;
  valorICMS: number;
  ncm: string;
  cfop: string;
  saldoDisponivel?: number;
  product?: ProductDto;
};

/** Dados de NF-e para UI (XML é gerado exclusivamente no backend). */
export type NFeDto = {
  id: string;
  tenantId: string;
  marketplace: MarketplaceCode;
  productId?: string;
  chave: string;
  numero: number;
  serie: number;
  natOp: string;
  cfop: string;
  ncm: string;
  destinatario: DestinatarioDto;
  valor: number;
  valorICMS: number;
  aliqICMS: number;
  status: FiscalStatus;
  emitidaEm: string;
  pedidoML: string;
  quantidade: number;
  tipo: "VENDA" | "REMESSA" | "RETORNO_SIMBOLICO" | "DEVOLUCAO" | "REMESSA_SIMBOLICA" | "REMESSA_AVANCO" | "TRANSFERENCIA_FILIAL" | "RETORNO_FISICO" | "INSULCESSO_DE_ENTREGA";
  saldoDisponivel?: number;
  itens?: NFeItemDto[];
  /** Chave(s) da NF-e referenciada — uma string ou várias (retorno multi-remessa). */
  nfeReferenciaChave?: string | string[];
  /** Todas as chaves referenciadas (retorno multi-remessa). */
  nfeReferenciaChaves?: string[];
  cteChaveRef?: string;
  validationStatus: "PENDING" | "APPROVED" | "REJECTED";
  validationMessage?: string;
  validationErrors?: string[];
  validationAudit?: NfeMcpAuditDto;
  /** Notas que referenciam esta (filhas na cadeia) — não usar no XML refNFe. */
  referenciadas?: { chave: string; tipo: string; numero: number; serie: number }[];
  fiscalPayload?: Record<string, unknown>;
};

export type NfeMcpAuditAchadoDto = {
  severidade: string;
  codigo: string;
  mensagem: string;
};

export type NfeMcpAuditDto = {
  valida: boolean;
  resumo: string;
  erros: string[];
  achados: NfeMcpAuditAchadoDto[];
  chave_acesso?: string;
  valida_estruturalmente?: boolean;
  chave_consistente?: boolean;
  emissor_ativo?: boolean;
  cnpj_emissor?: string;
  valor_total?: number;
  data_emissao?: string;
};

export type EmitenteEnderecoDto = {
  xLgr: string;
  nro: string;
  xCpl?: string;
  xBairro: string;
  cMun: string;
  xMun: string;
  uf: string;
  cep: string;
  cPais: number;
  xPais: string;
  fone?: string;
};

export type EmitenteDto = {
  cnpj: string;
  xNome: string;
  xFant: string;
  ie: string;
  iest?: string;
  crt: number;
  uf: string;
  endereco: EmitenteEnderecoDto;
};

export type CTeDto = {
  id: string;
  tenantId: string;
  chave: string;
  numero: number;
  serie: number;
  cfop: string;
  natOp: string;
  modal: string;
  origem: string;
  destino: string;
  valor: number;
  valorCarga: number;
  pesoCarga: number;
  status: FiscalStatus;
  emitidoEm: string;
  nfeChaveRef?: string;
  nfeNumeroRef?: number;
  nfeSerieRef?: number;
  fiscalPayload?: Record<string, unknown>;
  aliqIcms?: number;
  valorIcms?: number;
  ibsCbsVBc?: number;
  valorIbs?: number;
  valorCbs?: number;
  valorPis?: number;
  valorCofins?: number;
  vTotDFe?: number;
  aliqIbsUf?: number;
  aliqCbs?: number;
  vinculadoRemessa: boolean;
  vinculadoVenda?: boolean;
};

export type FiscalEventDto = {
  id: string;
  tipo: string;
  descricao: string;
  chaveRef?: string;
  serie?: number;
  numeroIni?: number;
  numeroFim?: number;
  ocorridoEm: string;
  protocolo: string;
  xJust?: string;
};

export type AuditEntryDto = {
  id: string;
  ator: string;
  acao: string;
  recurso: string;
  ocorridoEm: string;
  hash: string;
};

export type TimelineStepDto = {
  label: string;
  status: "done" | "current" | "pending";
  at?: string;
  meta?: string;
};

export type TimelineNfeStepDto = {
  kind: "nfe";
  tipo: NFeDto["tipo"];
  tipoLabel: string;
  chave: string;
  numero: number;
  serie: number;
  emitidaEm: string;
  quantidade: number;
  status: FiscalStatus;
  saldoDisponivel?: number;
  nfeReferenciaChave?: string;
};

export type TimelineEventStepDto = {
  kind: "event";
  eventTipo: "INUT" | "110111";
  eventId: string;
  eventLabel: string;
  serie: number;
  numero: number;
  numeroFim?: number;
  ocorridoEm: string;
  chaveRef?: string;
};

export type TimelineCteStepDto = {
  kind: "cte";
  label: string;
  chave: string;
  numero: number;
  serie: number;
  emitidaEm: string;
  status: FiscalStatus;
};

export type TimelineChainStepDto = TimelineNfeStepDto | TimelineEventStepDto | TimelineCteStepDto;

export type TimelineChainDto = {
  id: string;
  pedidoMl?: string;
  emitidaEm: string;
  status: "completa" | "parcial" | "cancelada";
  steps: TimelineChainStepDto[];
};

export type TimelineRemessaGroupDto = {
  remessaChave: string;
  remessaNumero?: number;
  remessaSerie?: number;
  emitidaEm: string;
  quantidadeRemessa?: number;
  saldoDisponivel?: number;
  cenarios: TimelineChainDto[];
};

export type ProductDto = {
  id: string;
  tenantId: string;
  sku: string;
  ean?: string;
  nome: string;
  ncm: string;
  cest?: string | null;
  exTipi?: string;
  origem: number;
  nfci?: string;
  unidade: string;
  preco: number;
  precoCusto: number;
  estoque: number;
  sujeitoSt?: boolean;
  taxRuleBaseId?: string;
};

export type TaxRuleCatalogEntry = {
  baseId: string;
  nome: string;
  origin: string;
  label: string;
};

export type ProductInput = {
  sku: string;
  ean?: string;
  nome: string;
  ncm: string;
  cest?: string | null;
  exTipi?: string;
  origem: number;
  nfci?: string;
  unidade: string;
  preco: number;
  precoCusto: number;
  estoque?: number;
  sujeitoSt?: boolean;
  taxRuleBaseId?: string;
};

export type TaxRuleDto = {
  id: string;
  nome: string;
  tipo: string;
  uf: string;
  origin?: string;
  cfop: string;
  aliquota: string;
  transactionType?: string;
  customerType?: string;
  source?: string;
  payload?: Record<string, unknown>;
};

/** Lista paginada da API (`offset`/`limit`): `PaginatedResponse` do backend. */
export type PageDto<T> = {
  data: T[];
  total: number;
  page: number;
  perPage: number;
  totalPages: number;
};

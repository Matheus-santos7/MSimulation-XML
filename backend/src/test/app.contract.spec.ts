/**
 * Contrato HTTP da API (rede de segurança da migração para NestJS).
 *
 * Sobe o app real com um Prisma fake (banco vazio) e confere status e corpo
 * das respostas que o frontend consome. Não precisa de banco nem de rede.
 *
 * Snapshot de rotas: `app.contract.routes.txt`. Para regravar depois de uma
 * mudança intencional de rota: `UPDATE_CONTRACT_SNAPSHOT=1 pnpm test`.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, it } from "vitest";
import type { FastifyInstance, InjectOptions, RouteOptions } from "fastify";

process.env.JWT_SECRET ??= "contract-test-secret-0123456789";

const { buildApp } = await import("../app.js");

const ROUTES_SNAPSHOT_PATH = new URL("./app.contract.routes.txt", import.meta.url);
const SAMPLE_ID = "00000000-0000-4000-8000-000000000000";
const USER_ID = "user-contract";
const TENANT_ID = "tenant-contract";
const TOKEN_VERSION = 1;

/** Rotas que não passam pelo hook de tenant (públicas, auth e lookup de onboarding). */
const TENANT_FREE_PREFIXES = ["/api/health", "/api/auth/", "/api/lookup/"];
/** Rotas sem JWT obrigatório no escopo (as de auth que exigem token usam hook próprio). */
const JWT_FREE_PREFIXES = ["/api/health", "/api/auth/"];

/** Rotas com `requireAdminHook` no código Fastify original (commit 5ed394f). */
const ADMIN_ROUTES = [
  "POST /api/products",
  "POST /api/products/import-spreadsheet",
  "POST /api/products/bulk-upsert",
  "PATCH /api/products/:id",
  "DELETE /api/products/:id",
  "DELETE /api/ctes/:chave",
  "POST /api/nfes/inutilizar",
  "GET /api/nfes/:chave/devolucao",
  "POST /api/nfes/:chave/devolucao",
  "POST /api/nfes/:chave/insulcesso",
  "POST /api/nfes/:chave/retorno-fisico",
  "GET /api/nfes/:chave/conferencia",
  "POST /api/nfes/:chave/conferencia",
  "POST /api/nfes/:chave/cancelamento",
  "DELETE /api/nfes/:chave",
  "PATCH /api/fiscal-settings",
  "PUT /api/fiscal-settings/marketplaces/:marketplace",
  "POST /api/fiscal-validation/backfill",
  "POST /api/unidades-logisticas/bulk-import",
  "POST /api/movimentacoes/remessa",
  "POST /api/movimentacoes/transferencia-filial",
  "POST /api/movimentacoes/avanco-cd",
  "POST /api/movimentacoes/remessa/realign-fifo",
  "POST /api/empresas/filiais",
  "PUT /api/empresas/filiais/:id",
  "DELETE /api/empresas/filiais/:id",
  "PATCH /api/empresas/papeis-fiscais",
  "POST /api/users",
  "PATCH /api/users/:id",
  "DELETE /api/users/:id",
  "POST /api/pedidos/:id/faturar",
  "POST /api/pedidos/checkout",
  "POST /api/tax-rules/bulk-upsert",
  "POST /api/tax-rules/import-spreadsheet",
  "DELETE /api/tax-rules",
] as const;

const MESSAGES = {
  unauthorized: "Não autorizado. Token ausente ou inválido.",
  sessionEnded: "Sessão encerrada. Entre novamente.",
  tenantRequired: "Cadastre uma empresa para continuar",
  emailNotVerified: "Confirme seu e-mail antes de continuar",
  adminRequired: "Apenas administradores podem executar esta ação",
  databaseUnavailable: "Banco de dados indisponível",
} as const;

type UserRow = {
  tokenVersion: number;
  tenantId: string | null;
  role: "ADMIN" | "MEMBER" | "RTC_2027";
  emailVerifiedAt: Date | null;
};

type FakePrismaOptions = {
  user?: Partial<UserRow>;
  transactionError?: Error;
  queryRawError?: Error;
};

type ContractRoute = { method: string; url: string };

const DEFAULT_USER: UserRow = {
  tokenVersion: TOKEN_VERSION,
  tenantId: TENANT_ID,
  role: "MEMBER",
  emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
};

/** Model Prisma vazio: listas vazias, contagem zero, busca única nula. */
const emptyModel = new Proxy(
  {},
  {
    get: (_target, operation) => async () => {
      const name = String(operation);
      if (name.startsWith("findMany")) return [];
      if (name === "count") return 0;
      if (name === "deleteMany") return { count: 0 };

      return null;
    },
  },
);

const fakeTransactionClient = new Proxy(
  {},
  {
    get: (_target, key) => {
      if (key === "$executeRaw" || key === "$queryRaw") return async () => [];
      // Evita que o Proxy seja tratado como thenable em `await`.
      if (key === "then") return undefined;

      return emptyModel;
    },
  },
);

function createFakePrisma(options: FakePrismaOptions = {}) {
  const user = { ...DEFAULT_USER, ...options.user };

  return {
    user: { findUnique: async () => user },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      if (options.transactionError) throw options.transactionError;

      return fn(fakeTransactionClient);
    },
    $queryRaw: async () => {
      if (options.queryRawError) throw options.queryRawError;

      return [{ ok: 1 }];
    },
    $disconnect: async () => {},
  };
}

/** Sobe a API e devolve a instância Fastify, que atende as rotas legadas e as do Nest. */
async function startApp(options: FakePrismaOptions = {}, onRoute?: (route: RouteOptions) => void) {
  const nest = await buildApp({
    logger: false,
    prisma: createFakePrisma(options) as never,
    onRoute,
  });
  const app = nest.getHttpAdapter().getInstance() as FastifyInstance;
  await app.ready();

  return app;
}

function accessToken(app: FastifyInstance, tokenVersion = TOKEN_VERSION): string {
  return app.jwt.sign({ userId: USER_ID, tenantId: TENANT_ID, tokenVersion, typ: "access" });
}

function bearer(token: string) {
  return { authorization: `Bearer ${token}` };
}

function fillPathParams(url: string): string {
  return url.replace(/:[A-Za-z0-9_]+/g, SAMPLE_ID);
}

function startsWithAny(url: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => url.startsWith(prefix));
}

/** Rotas de negócio, sem HEAD automático e sem o `OPTIONS *` do CORS. */
function businessRoutes(routes: readonly string[]): ContractRoute[] {
  return routes
    .map((line) => {
      const [method, url] = line.split(" ");

      return { method: method!, url: url! };
    })
    .filter((route) => route.url.startsWith("/api/"));
}

async function collectRoutes(): Promise<string[]> {
  const routes: string[] = [];
  const app = await startApp({}, (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) {
      if (method !== "HEAD") routes.push(`${method} ${route.url}`);
    }
  });
  await app.close();

  return [...new Set(routes)].sort();
}

const registeredRoutes = await collectRoutes();

describe("contrato HTTP — snapshot de rotas", () => {
  it("mantém o mesmo conjunto de métodos e paths", () => {
    const current = `${registeredRoutes.join("\n")}\n`;
    if (process.env.UPDATE_CONTRACT_SNAPSHOT === "1" || !existsSync(ROUTES_SNAPSHOT_PATH)) {
      writeFileSync(ROUTES_SNAPSHOT_PATH, current);
    }

    assert.equal(current, readFileSync(ROUTES_SNAPSHOT_PATH, "utf8"));
  });
});

describe("contrato HTTP — autenticação", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(() => app.close());

  it("responde 401 sem token em toda rota protegida", async () => {
    const protectedRoutes = businessRoutes(registeredRoutes).filter(
      (route) => !startsWithAny(route.url, JWT_FREE_PREFIXES),
    );
    assert.ok(protectedRoutes.length > 0);

    for (const route of protectedRoutes) {
      const res = await app.inject({
        method: route.method as never,
        url: fillPathParams(route.url),
      });
      assert.equal(res.statusCode, 401, `${route.method} ${route.url}`);
      assert.deepEqual(
        res.json(),
        { error: MESSAGES.unauthorized },
        `${route.method} ${route.url}`,
      );
    }
  });

  it("responde 401 com token malformado", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/pedidos",
      headers: bearer("invalid.token.value"),
    });

    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.json(), { error: MESSAGES.unauthorized });
  });

  it("responde 401 quando o tokenVersion do JWT não bate com o do usuário", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/pedidos",
      headers: bearer(accessToken(app, TOKEN_VERSION + 1)),
    });

    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.json(), { error: MESSAGES.sessionEnded });
  });
});

describe("contrato HTTP — guards de tenant, e-mail e papel", () => {
  it("responde 403 sem empresa em toda rota de negócio", async () => {
    const app = await startApp({ user: { tenantId: null } });
    const token = accessToken(app);
    const tenantRoutes = businessRoutes(registeredRoutes).filter(
      (route) => !startsWithAny(route.url, TENANT_FREE_PREFIXES),
    );

    try {
      for (const route of tenantRoutes) {
        const res = await app.inject({
          method: route.method as never,
          url: fillPathParams(route.url),
          headers: bearer(token),
        });
        assert.equal(res.statusCode, 403, `${route.method} ${route.url}`);
        assert.deepEqual(
          res.json(),
          { error: MESSAGES.tenantRequired },
          `${route.method} ${route.url}`,
        );
      }
    } finally {
      await app.close();
    }
  });

  it("responde 403 quando o e-mail não foi confirmado", async () => {
    const app = await startApp({ user: { emailVerifiedAt: null } });

    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/pedidos",
        headers: bearer(accessToken(app)),
      });

      assert.equal(res.statusCode, 403);
      assert.deepEqual(res.json(), { error: MESSAGES.emailNotVerified });
    } finally {
      await app.close();
    }
  });

  it("responde 403 em toda rota ADMIN para usuário MEMBER", async () => {
    const app = await startApp();
    const headers = bearer(accessToken(app));

    try {
      for (const route of ADMIN_ROUTES) {
        const [method, url] = route.split(" ");
        const res = await app.inject({
          method: method as never,
          url: fillPathParams(url!),
          payload: {},
          headers,
        });

        assert.equal(res.statusCode, 403, route);
        assert.deepEqual(res.json(), { error: MESSAGES.adminRequired }, route);
      }
    } finally {
      await app.close();
    }
  });
});

describe("contrato HTTP — respostas por módulo (banco vazio)", () => {
  let app: FastifyInstance;
  let token: string;

  beforeAll(async () => {
    app = await startApp();
    token = accessToken(app);
  });
  afterAll(() => app.close());

  const EMPTY_LIST_ROUTES = [
    "/api/pedidos",
    "/api/products",
    "/api/tax-rules",
    "/api/unidades-logisticas",
    "/api/movimentacoes-produto",
    "/api/nfes",
    "/api/ctes",
    "/api/timeline",
    "/api/fiscal-events",
    "/api/users",
    "/api/tenants",
    "/api/filiais",
  ];

  for (const url of EMPTY_LIST_ROUTES) {
    it(`GET ${url} devolve lista vazia`, async () => {
      const res = await app.inject({ method: "GET", url, headers: bearer(token) });

      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json(), []);
    });
  }

  for (const url of ["/api/pedidos", "/api/products"]) {
    it(`GET ${url}?offset&limit devolve a página vazia (P-4)`, async () => {
      const res = await app.inject({
        method: "GET",
        url: `${url}?offset=2&limit=20`,
        headers: bearer(token),
      });

      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json(), { data: [], total: 0, page: 2, perPage: 20, totalPages: 0 });
    });

    it(`GET ${url}?limit=0 recusa a página com 400`, async () => {
      const res = await app.inject({
        method: "GET",
        url: `${url}?limit=0`,
        headers: bearer(token),
      });

      assert.equal(res.statusCode, 400);
      assert.equal(res.json().error, "O tamanho mínimo da página é 1");
    });
  }

  it("GET /api/products?limit=500 limita a página a 100 itens", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/products?limit=500",
      headers: bearer(token),
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.json().perPage, 100);
  });

  it("GET /api/products/spreadsheet/template devolve o XLSX como anexo", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/products/spreadsheet/template",
      headers: bearer(token),
    });

    assert.equal(res.statusCode, 200);
    assert.equal(
      res.headers["content-type"],
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    assert.equal(res.headers["content-disposition"], 'attachment; filename="produtos-modelo.xlsx"');
    // XLSX é um ZIP: começa com "PK".
    assert.equal(res.rawPayload.subarray(0, 2).toString(), "PK");
  });

  it("GET /api/pedidos/:id inexistente devolve 404", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/pedidos/${SAMPLE_ID}`,
      headers: bearer(token),
    });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "Pedido não encontrado" });
  });

  it("GET /api/fiscal-settings sem empresa no banco devolve 404", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/fiscal-settings",
      headers: bearer(token),
    });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "Empresa não encontrada" });
  });

  it("GET /api/marketplaces lista os marketplaces e se já podem faturar", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/marketplaces",
      headers: bearer(token),
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(
      res
        .json()
        .map((m: { code: string; faturamentoDisponivel: boolean }) => [
          m.code,
          m.faturamentoDisponivel,
        ]),
      [
        ["MERCADO_LIVRE", true],
        ["SHOPEE", false],
        ["AMAZON", false],
        ["MAGALU", false],
      ],
    );
  });

  it("GET /api/unidades-logisticas recusa marketplace desconhecido no filtro", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/unidades-logisticas?marketplace=ALIEXPRESS",
      headers: bearer(token),
    });

    assert.equal(res.statusCode, 400);
    assert.ok(res.json().details.marketplace);
  });

  for (const url of ["/api/nfes", "/api/timeline"]) {
    it(`GET ${url} recusa marketplace desconhecido no filtro`, async () => {
      const res = await app.inject({
        method: "GET",
        url: `${url}?marketplace=ALIEXPRESS`,
        headers: bearer(token),
      });

      assert.equal(res.statusCode, 400);
      assert.equal(res.json().details.marketplace[0], "Marketplace inválido");
    });
  }

  it("GET /api/fiscal-settings/marketplaces/:marketplace sem empresa no banco devolve 404", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/fiscal-settings/marketplaces/SHOPEE",
      headers: bearer(token),
    });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "Empresa não encontrada" });
  });

  it("GET /api/fiscal-settings/marketplaces/:marketplace recusa marketplace desconhecido", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/fiscal-settings/marketplaces/ALIEXPRESS",
      headers: bearer(token),
    });

    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error, "Marketplace inválido");
  });

  it("POST /api/pedidos com corpo inválido devolve 400 no formato { error, details }", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/pedidos",
      payload: {},
      headers: bearer(token),
    });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), {
      error: "Informe o marketplace",
      details: {
        marketplace: ["Informe o marketplace"],
        items: ["Required"],
        comprador: ["Required"],
      },
    });
  });

  for (const url of ["/api/pedidos", "/api/auth/login"]) {
    it(`POST ${url} com JSON malformado devolve 400 { error } do parser`, async () => {
      const res = await app.inject({
        method: "POST",
        url,
        payload: "{ invalido",
        headers: { ...bearer(token), "content-type": "application/json" },
      });

      assert.equal(res.statusCode, 400);
      assert.deepEqual(Object.keys(res.json()), ["error"]);
      assert.match(res.json().error, /JSON/);
    });
  }

  it("POST /api/auth/login com corpo inválido devolve 400 no formato { error, details }", async () => {
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: {} });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), {
      error: "Required",
      details: { email: ["Required"], password: ["Required"] },
    });
  });
});

/** Corpo multipart com um único campo de arquivo `file`. */
function multipartFile(fileName: string, content: string) {
  const boundary = "----contract-boundary";
  const payload = [
    `--${boundary}`,
    `Content-Disposition: form-data; name="file"; filename="${fileName}"`,
    "Content-Type: application/octet-stream",
    "",
    content,
    `--${boundary}--`,
    "",
  ].join("\r\n");

  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

describe("contrato HTTP — uploads de planilha (ADMIN)", () => {
  let app: FastifyInstance;
  let headers: Record<string, string>;

  beforeAll(async () => {
    app = await startApp({ user: { role: "ADMIN" } });
    headers = bearer(accessToken(app));
  });
  afterAll(() => app.close());

  const NOT_MULTIPART = "Envie a planilha como multipart/form-data (campo file)";

  const CASES = [
    {
      url: "/api/tax-rules/import-spreadsheet",
      json: { status: 400, body: { error: NOT_MULTIPART } },
      badFormat: "Formato inválido. Envie um arquivo .xlsx",
    },
    {
      url: "/api/products/import-spreadsheet",
      json: { status: 400, body: { error: NOT_MULTIPART } },
      badFormat: "Formato inválido. Envie um arquivo .xlsx ou .csv",
    },
    {
      url: "/api/unidades-logisticas/bulk-import",
      json: null,
      badFormat: "Formato inválido. Envie um arquivo .xlsx",
    },
  ] as const;

  for (const testCase of CASES) {
    it(`POST ${testCase.url} recusa arquivo com extensão inválida`, async () => {
      const file = multipartFile("dados.txt", "abc");
      const res = await app.inject({
        method: "POST",
        url: testCase.url,
        payload: file.payload,
        headers: { ...headers, ...file.headers },
      });

      assert.equal(res.statusCode, 400);
      assert.deepEqual(res.json(), { error: testCase.badFormat });
    });

    if (testCase.json) {
      const expected = testCase.json;
      it(`POST ${testCase.url} recusa corpo que não é multipart`, async () => {
        const res = await app.inject({ method: "POST", url: testCase.url, payload: {}, headers });

        assert.equal(res.statusCode, expected.status);
        assert.deepEqual(res.json(), expected.body);
      });
    }
  }

  const MOVEMENT_VALIDATION_CASES = [
    { method: "POST", url: "/api/movimentacoes/remessa", error: "Payload inválido" },
    { method: "POST", url: "/api/movimentacoes/transferencia-filial", error: "Payload inválido" },
    { method: "POST", url: "/api/movimentacoes/avanco-cd", error: "Payload inválido" },
    { method: "POST", url: "/api/movimentacoes/remessa/realign-fifo", error: "SKU obrigatório" },
    { method: "GET", url: "/api/movimentacoes/saldo-cd", error: "productId obrigatório" },
  ] as const;

  for (const testCase of MOVEMENT_VALIDATION_CASES) {
    it(`${testCase.method} ${testCase.url} inválido devolve 400 "${testCase.error}" com details do flatten()`, async () => {
      const res = await app.inject({
        method: testCase.method,
        url: testCase.url,
        ...(testCase.method === "POST" ? { payload: {} } : {}),
        headers,
      });
      const body = res.json();

      assert.equal(res.statusCode, 400);
      assert.equal(body.error, testCase.error);
      assert.deepEqual(Object.keys(body.details).sort(), ["fieldErrors", "formErrors"]);
    });
  }

  it("GET /api/unidades-logisticas/:id inexistente devolve 404", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/unidades-logisticas/${SAMPLE_ID}`,
      headers,
    });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "Unidade não encontrada" });
  });

  it("POST /api/unidades-logisticas/bulk-import com JSON inválido devolve 400 com details", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/unidades-logisticas/bulk-import",
      payload: {},
      headers,
    });
    const body = res.json();

    assert.equal(res.statusCode, 400);
    assert.equal(body.error, "Payload inválido");
    assert.ok(body.details);
  });
});

describe("contrato HTTP — rate limit", () => {
  const PROTECTED_API_MAX_PER_MINUTE = 300;
  const LOGIN_MAX_PER_WINDOW = 10;

  async function statusesOf(app: FastifyInstance, count: number, request: InjectOptions) {
    const statuses: number[] = [];
    for (let i = 0; i < count; i += 1) {
      statuses.push((await app.inject(request)).statusCode);
    }

    return statuses;
  }

  it("API protegida divide 300 requisições autenticadas por minuto entre as rotas e depois responde 429", async () => {
    const app = await startApp();
    const headers = bearer(accessToken(app));

    try {
      const statuses = await statusesOf(app, PROTECTED_API_MAX_PER_MINUTE, {
        method: "GET",
        url: "/api/pedidos",
        headers,
      });
      const blocked = await app.inject({ method: "GET", url: "/api/products", headers });

      assert.ok(statuses.every((status) => status === 200));
      assert.equal(blocked.statusCode, 429);
      // O tempo restante depende de quanto as 300 requisições levaram ("1 minute", "59 seconds").
      assert.deepEqual(Object.keys(blocked.json()), ["error"]);
      assert.match(blocked.json().error, /^Rate limit exceeded, retry in /);
    } finally {
      await app.close();
    }
  });

  it("API protegida não conta requisições sem token (o JWT é checado antes do limite)", async () => {
    const app = await startApp();

    try {
      const statuses = await statusesOf(app, PROTECTED_API_MAX_PER_MINUTE + 1, {
        method: "GET",
        url: "/api/pedidos",
      });

      assert.ok(statuses.every((status) => status === 401));
    } finally {
      await app.close();
    }
  });

  it("login responde 403 (ban: 0) a partir da 11ª tentativa na janela", async () => {
    const app = await startApp();

    try {
      const request = { method: "POST", url: "/api/auth/login", payload: {} } as const;
      const statuses = await statusesOf(app, LOGIN_MAX_PER_WINDOW, request);
      const blocked = await app.inject(request);

      assert.ok(statuses.every((status) => status === 400));
      assert.equal(blocked.statusCode, 403);
      assert.deepEqual(blocked.json(), { error: "Rate limit exceeded, retry in 15 minutes" });
    } finally {
      await app.close();
    }
  });

  it("lookup responde 403 (ban: 0) a partir da 31ª consulta no minuto", async () => {
    const app = await startApp();
    const LOOKUP_MAX_PER_MINUTE = 30;

    try {
      // CNPJ inválido falha na validação, sem chamar a API externa.
      const request = {
        method: "GET",
        url: "/api/lookup/cnpj/abc",
        headers: bearer(accessToken(app)),
      } as const;
      const statuses = await statusesOf(app, LOOKUP_MAX_PER_MINUTE, request);
      const blocked = await app.inject(request);

      assert.ok(statuses.every((status) => status === 400));
      assert.equal(blocked.statusCode, 403);
      assert.deepEqual(blocked.json(), { error: "Rate limit exceeded, retry in 1 minute" });
    } finally {
      await app.close();
    }
  });

  it("health e /auth/me não têm rate limit", async () => {
    const app = await startApp();

    try {
      const health = await statusesOf(app, PROTECTED_API_MAX_PER_MINUTE + 1, {
        method: "GET",
        url: "/api/health",
      });
      const me = await statusesOf(app, PROTECTED_API_MAX_PER_MINUTE + 1, {
        method: "GET",
        url: "/api/auth/me",
      });

      assert.ok(health.every((status) => status === 200));
      assert.ok(me.every((status) => status === 401));
    } finally {
      await app.close();
    }
  });
});

describe("contrato HTTP — documentos fiscais", () => {
  const ACCESS_KEY = "3".repeat(44);
  let app: FastifyInstance;
  let headers: Record<string, string>;

  beforeAll(async () => {
    app = await startApp({ user: { role: "ADMIN" } });
    headers = bearer(accessToken(app));
  });
  afterAll(() => app.close());

  const NOT_FOUND_CASES = [
    { url: `/api/nfes/${ACCESS_KEY}/xml`, error: "NF-e não encontrada" },
    {
      url: `/api/nfes/${ACCESS_KEY}/xml?doc=evento`,
      error: "Evento de cancelamento não encontrado para esta NF-e",
    },
    { url: `/api/nfes/${ACCESS_KEY}`, error: "NF-e não encontrada" },
    { url: `/api/ctes/${ACCESS_KEY}/xml`, error: "CT-e não encontrado" },
    { url: `/api/ctes/${ACCESS_KEY}`, error: "CT-e não encontrado" },
    { url: "/api/fiscal-events/inut-1/xml", error: "Inutilização não encontrada" },
  ] as const;

  for (const testCase of NOT_FOUND_CASES) {
    it(`GET ${testCase.url} sem documento devolve 404`, async () => {
      const res = await app.inject({ method: "GET", url: testCase.url, headers });

      assert.equal(res.statusCode, 404);
      assert.deepEqual(res.json(), { error: testCase.error });
    });
  }

  it("DELETE /api/nfes/:chave inexistente devolve 404", async () => {
    const res = await app.inject({ method: "DELETE", url: `/api/nfes/${ACCESS_KEY}`, headers });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "NF-e não encontrada" });
  });

  it("GET /api/nfes/:chave com chave fora do formato devolve 400 Zod", async () => {
    const res = await app.inject({ method: "GET", url: "/api/nfes/123", headers });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(Object.keys(res.json()).sort(), ["details", "error"]);
  });

  it("POST /api/nfes/inutilizar sem corpo devolve 400 Zod", async () => {
    const res = await app.inject({ method: "POST", url: "/api/nfes/inutilizar", headers });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(Object.keys(res.json()).sort(), ["details", "error"]);
  });

  it("POST /api/nfes/:chave/cancelamento com justificativa curta devolve 400 Zod", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/nfes/${ACCESS_KEY}/cancelamento`,
      payload: { xJust: "curta" },
      headers,
    });

    assert.equal(res.statusCode, 400);
    assert.ok(res.json().details.xJust);
  });

  for (const url of ["/api/audit-logs", "/api/timeline/steps"]) {
    it(`GET ${url} devolve lista vazia`, async () => {
      const res = await app.inject({ method: "GET", url, headers });

      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json(), []);
    });
  }
});

/** Corpo multipart com vários arquivos no campo `files` e, se houver, o `clientName`. */
function multipartFiles(files: { fileName: string; content: string }[], clientName?: string) {
  const boundary = "----contract-boundary";
  const nameParts =
    clientName === undefined
      ? []
      : [`--${boundary}`, 'Content-Disposition: form-data; name="clientName"', "", clientName];
  const parts = files.flatMap((file) => [
    `--${boundary}`,
    `Content-Disposition: form-data; name="files"; filename="${file.fileName}"`,
    "Content-Type: application/xml",
    "",
    file.content,
  ]);
  const payload = [...nameParts, ...parts, `--${boundary}--`, ""].join("\r\n");

  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

describe("contrato HTTP — conversão RTC 2027 (MEMBER)", () => {
  const ROUTE = "/api/rtc-2027/conversions";
  const VENDA = readFileSync(
    new URL(
      "../modules/fiscal-documents/rtc-2027-conversion/test/fixtures/input/venda.xml",
      import.meta.url,
    ),
    "utf-8",
  );
  let app: FastifyInstance;
  let headers: Record<string, string>;

  beforeAll(async () => {
    app = await startApp();
    headers = bearer(accessToken(app));
  });
  afterAll(() => app.close());

  async function upload(files: { fileName: string; content: string }[], clientName = "Cliente X") {
    const body = multipartFiles(files, clientName);

    return app.inject({
      method: "POST",
      url: ROUTE,
      payload: body.payload,
      headers: { ...headers, ...body.headers },
    });
  }

  const vendas = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ fileName: `venda-${i}.xml`, content: VENDA }));

  it("GET lista vazia", async () => {
    const res = await app.inject({ method: "GET", url: ROUTE, headers });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), []);
  });

  it("GET XML inexistente devolve 404", async () => {
    const res = await app.inject({
      method: "GET",
      url: `${ROUTE}/${SAMPLE_ID}/documents/${SAMPLE_ID}/xml?version=original`,
      headers,
    });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "XML não encontrado" });
  });

  it("GET XML com id fora do formato devolve 400 Zod", async () => {
    const res = await app.inject({ method: "GET", url: `${ROUTE}/1/documents/2/xml`, headers });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(Object.keys(res.json()).sort(), ["details", "error"]);
  });

  it("POST recusa corpo que não é multipart", async () => {
    const res = await app.inject({ method: "POST", url: ROUTE, payload: {}, headers });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), {
      error: "Envie os XMLs como multipart/form-data (campo files)",
    });
  });

  it("POST recusa lote com menos de 4 XMLs", async () => {
    const res = await upload(vendas(3));

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), {
      error:
        "Envie de 4 a 20 XMLs: a cadeia completa, com Remessa, Retorno, Venda e Devolução (e os CT-e, se houver)",
    });
  });

  it("POST recusa mais de 20 arquivos", async () => {
    const res = await upload(vendas(21));

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), { error: "Envie de 4 a 20 XMLs de até 500 KB cada" });
  });

  it("POST recusa lote sem o nome do cliente", async () => {
    const res = await upload(vendas(4), "  ");

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), { error: "Informe o nome do cliente (até 120 caracteres)" });
  });

  it("GET export sem cenários do cliente devolve 404", async () => {
    const id = "8f2c1a77-0000-4000-8000-000000000001";
    const res = await app.inject({
      method: "GET",
      url: `${ROUTE}/export?client=Ninguem&ids=${id}`,
      headers,
    });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "Nenhum cenário convertido para esta seleção" });
  });

  it("DELETE de cenário inexistente devolve 404", async () => {
    const res = await app.inject({
      method: "DELETE",
      url: `${ROUTE}/8f2c1a77-0000-4000-8000-000000000001`,
      headers,
    });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "Cenário não encontrado" });
  });

  it("DELETE recusa id inválido com 400", async () => {
    const res = await app.inject({ method: "DELETE", url: `${ROUTE}/abc`, headers });

    assert.equal(res.statusCode, 400);
  });

  it("GET export recusa cenário com id inválido com 400", async () => {
    const res = await app.inject({
      method: "GET",
      url: `${ROUTE}/export?client=Ninguem&ids=abc`,
      headers,
    });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(Object.keys(res.json()).sort(), ["details", "error"]);
  });

  it("GET export sem cliente devolve 400 Zod", async () => {
    const res = await app.inject({ method: "GET", url: `${ROUTE}/export`, headers });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(Object.keys(res.json()).sort(), ["details", "error"]);
  });

  it("POST recusa XML com entidade externa (XXE) antes de converter", async () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><x>&xxe;</x>`;
    const res = await upload([...vendas(3), { fileName: "ataque.xml", content: xxe }]);

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), {
      error: "XML recusado — nenhuma alteração foi feita",
      details: ["ataque.xml: declarações DOCTYPE/ENTITY não são permitidas"],
    });
  });

  it("POST bloqueia lote inconsistente com 422 e a lista de motivos", async () => {
    const res = await upload(vendas(4));
    const body = res.json();

    assert.equal(res.statusCode, 422);
    assert.equal(body.error, "Lote bloqueado — nenhuma alteração foi feita");
    assert.ok(body.details.includes("Nota de Remessa AUSENTE."));
  });
});

describe("contrato HTTP — login exclusivo RTC 2027", () => {
  let app: FastifyInstance;
  let headers: Record<string, string>;

  beforeAll(async () => {
    app = await startApp({ user: { role: "RTC_2027" } });
    headers = bearer(accessToken(app));
  });
  afterAll(() => app.close());

  it("GET da conversão RTC 2027 passa", async () => {
    const res = await app.inject({ method: "GET", url: "/api/rtc-2027/conversions", headers });

    assert.equal(res.statusCode, 200);
  });

  for (const url of ["/api/nfes", "/api/users", "/api/timeline/steps"]) {
    it(`GET ${url} devolve 403`, async () => {
      const res = await app.inject({ method: "GET", url, headers });

      assert.equal(res.statusCode, 403);
      assert.deepEqual(res.json(), { error: "Este login acessa somente a Conversão RTC 2027" });
    });
  }
});

describe("contrato HTTP — pedidos (ADMIN)", () => {
  let app: FastifyInstance;
  let headers: Record<string, string>;

  beforeAll(async () => {
    app = await startApp({ user: { role: "ADMIN" } });
    headers = bearer(accessToken(app));
  });
  afterAll(() => app.close());

  const NOT_FOUND_CASES = [
    { method: "GET", url: `/api/pedidos/${SAMPLE_ID}/integracao` },
    { method: "POST", url: `/api/pedidos/${SAMPLE_ID}/faturar` },
    { method: "DELETE", url: `/api/pedidos/${SAMPLE_ID}` },
  ] as const;

  for (const testCase of NOT_FOUND_CASES) {
    it(`${testCase.method} ${testCase.url} inexistente devolve 404`, async () => {
      const res = await app.inject({ method: testCase.method, url: testCase.url, headers });

      assert.equal(res.statusCode, 404);
      assert.deepEqual(res.json(), { error: "Pedido não encontrado" });
    });
  }

  for (const testCase of [
    { method: "POST", url: "/api/pedidos/checkout" },
    { method: "PATCH", url: `/api/pedidos/${SAMPLE_ID}` },
  ] as const) {
    it(`${testCase.method} ${testCase.url} com corpo inválido devolve 400 Zod`, async () => {
      const res = await app.inject({
        method: testCase.method,
        url: testCase.url,
        payload: {},
        headers,
      });

      assert.equal(res.statusCode, 400);
      assert.deepEqual(res.json(), {
        error: "Informe o marketplace",
        details: {
          marketplace: ["Informe o marketplace"],
          items: ["Required"],
          comprador: ["Required"],
        },
      });
    });
  }
});

describe("contrato HTTP — auth", () => {
  let app: FastifyInstance;
  let headers: Record<string, string>;

  beforeAll(async () => {
    app = await startApp();
    headers = bearer(accessToken(app));
  });
  afterAll(() => app.close());

  const VALIDATION_CASES = [
    { url: "/api/auth/register", details: { email: ["Required"], password: ["Required"] } },
    { url: "/api/auth/refresh", details: { refreshToken: ["Required"] } },
    { url: "/api/auth/forgot-password", details: { email: ["Required"] } },
    { url: "/api/auth/reset-password", details: { token: ["Required"], password: ["Required"] } },
    {
      url: "/api/auth/login/verify-2fa",
      details: { twoFactorToken: ["Required"], code: ["Required"] },
    },
    { url: "/api/auth/verify-email", details: { token: ["Required"] } },
    { url: "/api/auth/2fa/enable", details: { code: ["Required"] }, authenticated: true },
    {
      url: "/api/auth/2fa/disable",
      details: { password: ["Required"], code: ["Required"] },
      authenticated: true,
    },
  ] as const;

  for (const testCase of VALIDATION_CASES) {
    it(`POST ${testCase.url} com corpo vazio devolve 400 { error, details }`, async () => {
      const res = await app.inject({
        method: "POST",
        url: testCase.url,
        payload: {},
        headers: "authenticated" in testCase ? headers : {},
      });

      assert.equal(res.statusCode, 400);
      assert.deepEqual(res.json(), { error: "Required", details: testCase.details });
    });
  }

  const AUTHENTICATED_ROUTES = [
    "GET /api/auth/me",
    "GET /api/auth/2fa/status",
    "POST /api/auth/2fa/setup",
    "POST /api/auth/2fa/enable",
    "POST /api/auth/2fa/disable",
    "POST /api/auth/resend-verification",
    "POST /api/auth/onboarding/tenant",
  ] as const;

  it("responde 401 sem token nas rotas de auth que exigem sessão", async () => {
    for (const route of AUTHENTICATED_ROUTES) {
      const [method, url] = route.split(" ");
      const res = await app.inject({
        method: method as never,
        url: url!,
        payload: method === "POST" ? {} : undefined,
      });

      assert.equal(res.statusCode, 401, route);
      assert.deepEqual(res.json(), { error: MESSAGES.unauthorized }, route);
    }
  });

  it("POST /api/auth/logout sem token nem refresh devolve 204", async () => {
    const res = await app.inject({ method: "POST", url: "/api/auth/logout", payload: {} });

    assert.equal(res.statusCode, 204);
    assert.equal(res.body, "");
  });

  it("GET /api/auth/me de usuário inexistente devolve 404", async () => {
    const res = await app.inject({ method: "GET", url: "/api/auth/me", headers });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "Usuário não encontrado" });
  });

  it("GET /api/auth/2fa/status devolve o estado do 2FA", async () => {
    const res = await app.inject({ method: "GET", url: "/api/auth/2fa/status", headers });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { enabled: false });
  });

  it("POST /api/auth/2fa/setup de usuário inexistente devolve 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/2fa/setup",
      payload: {},
      headers,
    });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), { error: "Usuário não encontrado" });
  });

  it("POST /api/auth/resend-verification responde a mensagem genérica", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/resend-verification",
      payload: {},
      headers,
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), {
      message: "Se o e-mail estiver cadastrado, você receberá um link de verificação em instantes.",
    });
  });

  it("POST /api/auth/onboarding/tenant com empresa já cadastrada devolve 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/onboarding/tenant",
      payload: {},
      headers,
    });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), { error: "Empresa já cadastrada nesta conta" });
  });

  it("POST /api/auth/onboarding/tenant sem empresa valida o corpo com Zod", async () => {
    const appWithoutTenant = await startApp({ user: { tenantId: null } });

    try {
      const res = await appWithoutTenant.inject({
        method: "POST",
        url: "/api/auth/onboarding/tenant",
        payload: {},
        headers: bearer(accessToken(appWithoutTenant)),
      });

      assert.equal(res.statusCode, 400);
      assert.equal(res.json().error, "Required");
      assert.ok(res.json().details.razaoSocial);
    } finally {
      await appWithoutTenant.close();
    }
  });

  it("rota de auth responde 503 quando a transação não conecta", async () => {
    const appWithoutDb = await startApp({
      transactionError: new Error("connect ECONNREFUSED 127.0.0.1:5432"),
    });

    try {
      const res = await appWithoutDb.inject({
        method: "POST",
        url: "/api/auth/refresh",
        payload: { refreshToken: "x" },
      });

      assert.equal(res.statusCode, 503);
      assert.deepEqual(res.json(), { error: MESSAGES.databaseUnavailable });
    } finally {
      await appWithoutDb.close();
    }
  });
});

describe("contrato HTTP — tenant e usuários (org)", () => {
  const OWN_TENANT_ID = "11111111-1111-4111-8111-111111111111";
  let app: FastifyInstance;
  let headers: Record<string, string>;

  beforeAll(async () => {
    app = await startApp({ user: { tenantId: OWN_TENANT_ID } });
    headers = bearer(accessToken(app));
  });
  afterAll(() => app.close());

  it("GET /api/tenants/:id de outra empresa devolve 404", async () => {
    const res = await app.inject({ method: "GET", url: `/api/tenants/${SAMPLE_ID}`, headers });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "Empresa não encontrada" });
  });

  it("PATCH /api/tenants/:id de outra empresa devolve 404 antes de validar o corpo", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/tenants/${SAMPLE_ID}`,
      payload: { cnpj: 1 },
      headers,
    });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "Empresa não encontrada" });
  });

  it("POST /api/tenants é bloqueado com 403", async () => {
    const res = await app.inject({ method: "POST", url: "/api/tenants", payload: {}, headers });

    assert.equal(res.statusCode, 403);
    assert.deepEqual(res.json(), {
      error: "Cadastro de empresas não disponível via API autenticada",
    });
  });

  it("DELETE /api/tenants/:id responde 403 para a própria empresa e 404 para outra", async () => {
    const own = await app.inject({
      method: "DELETE",
      url: `/api/tenants/${OWN_TENANT_ID}`,
      headers,
    });
    const other = await app.inject({ method: "DELETE", url: `/api/tenants/${SAMPLE_ID}`, headers });

    assert.equal(own.statusCode, 403);
    assert.deepEqual(own.json(), { error: "Exclusão de empresa não permitida" });
    assert.equal(other.statusCode, 404);
  });

  it("GET /api/users/:id com id inválido devolve 400 { error, details }", async () => {
    const res = await app.inject({ method: "GET", url: "/api/users/abc", headers });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), { error: "ID inválido", details: { id: ["ID inválido"] } });
  });
});

describe("contrato HTTP — health e banco indisponível", () => {
  it("GET /api/health responde ok com banco disponível", async () => {
    const app = await startApp();

    try {
      const res = await app.inject({ method: "GET", url: "/api/health" });
      const body = res.json();

      assert.equal(res.statusCode, 200);
      assert.equal(body.status, "ok");
      assert.equal(body.service, "api");
      assert.equal(body.database, "ok");
      assert.ok(!Number.isNaN(Date.parse(body.timestamp)));
    } finally {
      await app.close();
    }
  });

  it("GET /api/health responde 503 degraded quando o banco falha", async () => {
    const app = await startApp({ queryRawError: new Error("connect ECONNREFUSED 127.0.0.1:5432") });

    try {
      const res = await app.inject({ method: "GET", url: "/api/health" });

      assert.equal(res.statusCode, 503);
      assert.equal(res.json().status, "degraded");
      assert.equal(res.json().database, "unavailable");
    } finally {
      await app.close();
    }
  });

  it("rota protegida responde 503 quando a transação não conecta", async () => {
    const app = await startApp({
      transactionError: new Error("connect ECONNREFUSED 127.0.0.1:5432"),
    });

    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/pedidos",
        headers: bearer(accessToken(app)),
      });

      assert.equal(res.statusCode, 503);
      assert.deepEqual(res.json(), { error: MESSAGES.databaseUnavailable });
    } finally {
      await app.close();
    }
  });
});

# Remoção da conversão de XML RTC 2027

A conversão de XML de NF-e para o layout da Reforma Tributária (RTC 2027) é **temporária**. Ela existe para os analistas testarem as regras de IBS/CBS em XMLs já emitidos. A partir de **01/01/2027** o sistema passa a emitir o XML já no layout novo, e a conversão deixa de fazer sentido.

O que já acontece sozinho na virada do ano:

- O backend recusa novos uploads com **410** (`RTC_2027_CONVERSION_DEADLINE` em `rules/rtc-2027.constants.ts`).
- O frontend esconde o formulário de upload (`isRtc2027UploadOpen` em `frontend/src/lib/fiscal-api/rtc-2027.ts`).
- A lista e o download dos XMLs continuam funcionando.

A remoção do código é manual. Este guia diz o que apagar e em que ordem.

## Antes de remover

1. **Confirme que ninguém usa mais.**

   ```sql
   SELECT max(created_at), count(*) FROM rtc_2027_conversions;
   ```

   Rode num ambiente com acesso de leitura. Lembre que a RLS só devolve linhas com `app.tenant_id` configurado; para contar tudo, use o papel dono das tabelas.

2. **Decida o que fazer com o histórico.** As tabelas `rtc_2027_conversions` e `rtc_2027_conversion_documents` guardam o XML original e o convertido de cada lote. Há três caminhos:
   - **Manter as tabelas** e remover só o código. As tabelas ficam órfãs, mas nada se perde.
   - **Exportar e apagar.** Faça o dump das duas tabelas (`pg_dump -t rtc_2027_conversions -t rtc_2027_conversion_documents`), guarde o arquivo e depois rode a migration de remoção (passo 4).
   - **Apagar direto**, se os XMLs não tiverem mais valor.

3. Faça a remoção em **um PR por pacote**, como pede o `CLAUDE.md`: primeiro o frontend e depois o backend. O frontend chama o backend, então quem sai primeiro é o frontend.

## PR 1 — Frontend

| Ação | Arquivo |
|---|---|
| Apagar | `frontend/src/components/rtc-2027-conversions.tsx` |
| Apagar a pasta (página e server action) | `frontend/src/app/(app)/conversao-rtc-2027/` |
| Apagar | `frontend/src/lib/fiscal-api/rtc-2027.ts` |
| Tirar a linha `export * from "./rtc-2027";` | `frontend/src/lib/fiscal-api/index.ts` |
| Tirar a função `rtc2027XmlHref` e o teste dela | `frontend/src/lib/fiscal-xml-routes.ts` e `fiscal-xml-routes.test.ts` |
| Tirar o prefixo `"rtc-2027/conversions/"` da allowlist e o teste dele | `frontend/src/lib/http/bff-path.ts` e `bff-path.test.ts` |
| Tirar o item "Conversão RTC 2027" do `NAV_OPERACIONAL` e o import do ícone `FileCog` | `frontend/src/components/app-shell.tsx` |

Para conferir que não sobrou nada:

```bash
grep -rni "rtc2027\|rtc-2027" frontend/src
pnpm lint
pnpm --filter @msimulation-xml/frontend test
```

## PR 2 — Backend

1. **Código.** Apague a pasta inteira `backend/src/modules/fiscal-documents/rtc-2027-conversion/`. Ela contém o módulo, as regras, os DTOs, os testes e os fixtures.

2. **Registro no módulo.** Em `backend/src/modules/fiscal-documents/fiscal-documents.module.ts`, tire:
   - os imports de `Rtc2027ConversionController`, `Rtc2027ConversionRepository` e `Rtc2027ConversionService`;
   - o controller da lista `controllers`;
   - os dois providers;
   - a linha `rtc-2027-conversion/` da tabela no comentário do módulo.

3. **Contrato HTTP.** Em `backend/src/test/app.contract.spec.ts`, tire o bloco `describe("contrato HTTP — conversão RTC 2027 (MEMBER)")` e a função `multipartFiles`. Depois regrave o snapshot:

   ```bash
   UPDATE_CONTRACT_SNAPSHOT=1 pnpm --filter @msimulation-xml/backend test
   ```

   Saem 3 linhas de `src/test/app.contract.routes.txt`:

   ```
   GET /api/rtc-2027/conversions
   GET /api/rtc-2027/conversions/:id/documents/:documentId/xml
   POST /api/rtc-2027/conversions
   ```

4. **Banco (só se o histórico não for mantido).**
   - Em `backend/src/test/rls.spec.ts`, tire o caso `should hide RTC 2027 conversions and their XMLs of another tenant`.
   - Em `backend/prisma/schema.prisma`, tire os modelos `Rtc2027Conversion` e `Rtc2027ConversionDocument` e as duas relações no `Tenant` (`rtc2027Conversions`, `rtc2027ConversionDocuments`).
   - Gere a migration e rode o `db:generate`:

     ```bash
     pnpm --filter @msimulation-xml/backend exec prisma migrate dev --create-only --name remove_rtc_2027_conversions
     pnpm --filter @msimulation-xml/backend db:generate
     ```

   - Confira se o SQL gerado faz só isto (as policies de RLS caem junto com a tabela):

     ```sql
     DROP TABLE "rtc_2027_conversion_documents";
     DROP TABLE "rtc_2027_conversions";
     ```

   - **Não apague** a migration antiga `20261201090000_rtc_2027_conversions`. O histórico de migrations do Prisma precisa dela.
   - Antes de produção, verifique a migration num Postgres local (veja a seção Integração do `CLAUDE.md`). Em produção, `db:migrate:deploy` **só com confirmação**.

   Se o histórico for mantido, pule este passo: o schema e as tabelas ficam como estão.

5. **Dependências.** `decimal.js` e `@xmldom/xmldom` entraram no `backend/package.json` só para esta feature. Antes de tirar, confira se outro código do backend passou a usar:

   ```bash
   grep -rn "decimal.js\|@xmldom/xmldom" backend/src
   ```

   Se não houver nenhum uso, rode:

   ```bash
   pnpm --filter @msimulation-xml/backend remove decimal.js @xmldom/xmldom
   pnpm depcheck
   ```

   O `fiscal-core` continua dependendo do próprio `@xmldom/xmldom`. Isso não muda.

6. **Definição de pronto.** Rode tudo:

   ```bash
   pnpm --filter @msimulation-xml/backend lint
   pnpm --filter @msimulation-xml/backend exec tsc --noEmit -p tsconfig.test.json
   pnpm test:backend
   pnpm depcheck
   grep -rni "rtc2027\|rtc-2027\|rtc_2027" backend/src   # só o client gerado pode aparecer, e só se as tabelas ficaram
   ```

## Login exclusivo `RTC_2027`

O papel `RTC_2027` (enum `UserRole`) dá um login que só vê a conversão. Para removê-lo:

1. Troque esses usuários para `MEMBER` ou exclua-os (`UPDATE users SET role = 'MEMBER' WHERE role = 'RTC_2027'`).
2. Apague `Rtc2027ScopeGuard`, `RTC_2027_SCOPE` e `@Rtc2027Scope()` (`backend/src/nest/auth/guards.ts`, `backend/src/nest/api-access.decorators.ts`) e o `isRtc2027Only` de `lib/auth/access-control.ts`.
3. Tire `RTC_2027` dos tipos de papel (backend e frontend), do DTO de criação de membro e do select "Acesso" em `usuario-form-fields.tsx`.
4. No frontend, apague `isRtc2027OnlyRole`, `isRtc2027OnlyPath` e `RTC_2027_ONLY_HOME` (`lib/auth/roles.ts`), o bloco `rtc2027Only` do `app-shell.tsx` (o `useEffect` que devolve o login à página dele) e a prop `rtc2027Only` do layout `(app)`. O redirect fica no `AppShell` (cliente) de propósito: o layout do servidor é reaproveitado entre navegações e um redirect por caminho nele virava loop.
5. O Postgres não remove valor de enum: para tirar `RTC_2027` do tipo, recrie o enum numa migration.

## Fora do código

- O PRD `.claude/prds/conversao-xml-nfe-rtc-2027.prd.md` tem o marco 3, "Desativação": marque como `complete`.
- O script Python original (`manipuladorReforma2027`) também pode ser arquivado.
- O sucessor desta feature é a emissão nativa dos campos RTC na geração do XML (`packages/nfe-xml`), que tem PRD próprio.

/**
 * Papel do utilizador dentro do tenant. ADMIN gere utilizadores; MEMBER é operacional;
 * RTC_2027 só acessa a Conversão RTC 2027 (temporário, até 01/01/2027).
 */
export type OrgUserRole = "ADMIN" | "MEMBER" | "RTC_2027";

/**
 * Utilizador vinculado a um tenant (visão Org / gestão de equipa).
 *
 * Diferente de `AuthUser` no módulo auth: aqui expõe apenas dados seguros para
 * listagem e CRUD administrativo (sem password, lockout ou 2FA).
 *
 * Regras:
 * - `tenantId` obrigatório neste contexto (rotas org exigem tenant no JWT)
 * - E-mail único globalmente (`@@unique([email])` no Prisma)
 * - O fundador do onboarding recebe `ADMIN`; convidados criados via API são `MEMBER`
 */
export type OrgUser = {
  id: string;
  tenantId: string;
  email: string;
  name?: string;
  role: OrgUserRole;
  createdAt: string;
  updatedAt: string;
};

export type CreateMemberData = {
  email: string;
  name?: string;
  passwordHash: string;
  role: Exclude<OrgUserRole, "ADMIN">;
};

export type UpdateMemberData = {
  email?: string;
  name?: string | null;
  passwordHash?: string;
};

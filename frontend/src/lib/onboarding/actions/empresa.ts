"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AuthApiError } from "@/lib/auth/api/client";
import { logoutApi } from "@/lib/auth/api/session";
import {
  clearAuthSession,
  getAccessToken,
  getRefreshToken,
  setAuthSession,
} from "@/lib/auth/session";
import { formatFieldErrors, inputToFormValues } from "@/lib/empresa-form";
import { enrichEmpresaFromCep } from "@/lib/enrich-empresa-cep";
import { onboardingTenantApi } from "@/lib/onboarding/api";
import { parseEmpresaForm } from "@/lib/parse-empresa-form";
import { toUserFacingError } from "@/lib/user-facing-error";
import type { OnboardingEmpresaState } from "./types";

/** Mensagem do 409 do backend (`OrgError.TenantConflict` no onboarding). */
const CNPJ_JA_CADASTRADO = "CNPJ já cadastrado";

export async function onboardingEmpresaAction(
  _prev: OnboardingEmpresaState,
  formData: FormData,
): Promise<OnboardingEmpresaState> {
  const parsed = parseEmpresaForm(formData);
  const values = inputToFormValues(parsed);
  const accessToken = await getAccessToken();

  if (!accessToken) {
    redirect("/login");
  }

  let cnpjJaCadastrado = false;
  try {
    const session = await onboardingTenantApi(accessToken, await enrichEmpresaFromCep(parsed));
    await setAuthSession(session);
  } catch (e) {
    cnpjJaCadastrado = e instanceof Error && e.message === CNPJ_JA_CADASTRADO;
    if (!cnpjJaCadastrado) {
      const fieldErrors = e instanceof AuthApiError ? e.fieldErrors : undefined;
      return {
        error:
          formatFieldErrors(fieldErrors) ??
          toUserFacingError(e instanceof Error ? e.message : undefined, {
            fallback: "Erro ao cadastrar empresa. Tente novamente em instantes.",
          }),
        fieldErrors,
        values,
      };
    }
  }

  // A empresa já existe: este login não pode criá-la de novo. Encerra a sessão (senão o login
  // devolveria o usuário a esta tela) e explica no login que o vínculo é feito pelo suporte.
  if (cnpjJaCadastrado) {
    await logoutApi(await getRefreshToken(), accessToken);
    await clearAuthSession();
    redirect("/login?motivo=cnpj-cadastrado");
  }

  revalidatePath("/");
  redirect("/");
}

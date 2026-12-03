"use client";

import { useActionState } from "react";
import {
  converterRtc2027Action,
  type Rtc2027UploadState,
} from "@/app/(app)/conversao-rtc-2027/actions";
import { XmlLinkPair } from "@/components/fiscal-xml-actions";
import { Button } from "@/components/ui/button";
import type { Rtc2027ConversionDto } from "@/lib/fiscal-api";
import { rtc2027XmlHref } from "@/lib/fiscal-xml-routes";
import { toUserFacingError } from "@/lib/user-facing-error";

type Props = {
  conversions: Rtc2027ConversionDto[];
  /** Depois de 01/01/2027 o upload some; o histórico continua. */
  uploadOpen: boolean;
};

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

export function Rtc2027Conversions({ conversions, uploadOpen }: Props) {
  const [state, action, pending] = useActionState<Rtc2027UploadState, FormData>(
    converterRtc2027Action,
    {},
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {uploadOpen && (
        <form action={action} className="space-y-2 border-b border-border/70 px-4 py-3">
          <p className="text-xs text-muted-foreground">
            Envie os 4 XMLs de NF-e do cenário (Remessa, Retorno, Venda e Devolução) e, se houver,
            o CT-e da Remessa e o da Venda. O XML convertido mantém a assinatura original, que
            deixa de ser válida: use só para teste.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="file"
              name="files"
              multiple
              accept=".xml,application/xml,text/xml"
              aria-label="XMLs do cenário"
              className="block text-sm text-muted-foreground file:mr-3 file:rounded file:border file:border-border file:bg-background file:px-3 file:py-1.5 file:text-foreground"
            />
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? "Convertendo…" : "Converter para RTC 2027"}
            </Button>
          </div>
          {state.error && (
            <div role="alert" className="text-sm text-destructive">
              <p>{toUserFacingError(state.error)}</p>
              {state.details && state.details.length > 0 && (
                <ul className="mt-1 list-disc pl-5 text-xs">
                  {state.details.map((detail) => (
                    <li key={detail}>{detail}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {state.success && (
            <p className="text-sm text-success">Lote convertido. Os XMLs estão na lista abaixo.</p>
          )}
        </form>
      )}

      {conversions.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">Nenhum lote convertido ainda.</p>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-border/60 overflow-y-auto">
          {conversions.map((conversion) => (
            <li key={conversion.id} className="space-y-2 px-4 py-3">
              <p className="text-xs text-muted-foreground">
                {dateTime.format(new Date(conversion.createdAt))} · {conversion.ntVersion}
              </p>
              <ol className="flex flex-wrap items-start gap-2">
                {conversion.documents.map((doc, index) => (
                  <li key={doc.id} className="flex items-start gap-2">
                    {index > 0 && (
                      <span aria-hidden className="pt-1 text-muted-foreground">
                        →
                      </span>
                    )}
                    <details className="rounded-md border border-border bg-background px-2 py-1">
                      <summary className="cursor-pointer text-sm font-medium">
                        {doc.tipo}
                        <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                          …{doc.chave.slice(-8)}
                        </span>
                        {doc.avisos.length > 0 && (
                          <span className="ml-2 text-[11px] text-amber-600">
                            {doc.avisos.length} aviso(s)
                          </span>
                        )}
                      </summary>
                      <div className="mt-2 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-muted-foreground">Original</span>
                          <XmlLinkPair
                            label={`Original ${doc.tipo}`}
                            hrefs={rtc2027XmlHref(conversion.id, doc.id, "original")}
                            compact
                          />
                          <span className="text-muted-foreground">Convertido</span>
                          <XmlLinkPair
                            label={`RTC 2027 ${doc.tipo}`}
                            hrefs={rtc2027XmlHref(conversion.id, doc.id, "converted")}
                            compact
                          />
                        </div>
                        <table className="w-full border-collapse">
                          <thead>
                            <tr className="text-left text-muted-foreground">
                              <th className="pr-3 font-medium">Campo</th>
                              <th className="pr-3 font-medium">Antes</th>
                              <th className="font-medium">Depois</th>
                            </tr>
                          </thead>
                          <tbody className="font-mono">
                            {doc.campos.map((campo) => (
                              <tr key={campo.campo}>
                                <td className="pr-3">{campo.campo}</td>
                                <td className="pr-3">{campo.antes}</td>
                                <td>{campo.depois}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {doc.avisos.length > 0 && (
                          <ul className="list-disc pl-4 text-amber-600">
                            {doc.avisos.map((aviso) => (
                              <li key={aviso}>{aviso}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </details>
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

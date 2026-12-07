"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import { AlertTriangle, Download, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  apagarCenarioRtc2027Action,
  converterRtc2027Action,
  type Rtc2027UploadState,
} from "@/app/(app)/conversao-rtc-2027/actions";
import { XmlLinkPair } from "@/components/fiscal-xml-actions";
import { Button } from "@/components/ui/button";
import type { Rtc2027ConversionDto, Rtc2027DocumentDto } from "@/lib/fiscal-api";
import { RTC_2027_MAX_CLIENT_NAME, rtc2027ExportPath } from "@/lib/fiscal-api/rtc-2027-shared";
import { rtc2027XmlHref } from "@/lib/fiscal-xml-routes";
import { downloadFromApi } from "@/lib/http/authenticated-fetch";
import { panelSurfaceClass } from "@/lib/ui/shell-styles";
import { toUserFacingError } from "@/lib/user-facing-error";
import { cn } from "@/lib/utils";

type Props = {
  conversions: Rtc2027ConversionDto[];
  /** Depois de 01/01/2027 o upload some; o histórico continua. */
  uploadOpen: boolean;
};

/** Lotes enviados antes do campo "Cliente" existir. */
const NO_CLIENT = "";

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

const fieldClass =
  "h-9 w-full rounded-md border border-border bg-background px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function Rtc2027Conversions({ conversions, uploadOpen }: Props) {
  const [state, action, pending] = useActionState<Rtc2027UploadState, FormData>(
    converterRtc2027Action,
    {},
  );
  const clients = useMemo(() => clientsOf(conversions), [conversions]);
  const [selected, setSelected] = useState(clients[0] ?? NO_CLIENT);

  // Depois do envio, a linha do tempo abre no cliente que acabou de receber o lote (ajuste de
  // estado durante o render, sem efeito).
  const [handled, setHandled] = useState(state);
  if (state !== handled) {
    setHandled(state);
    if (state.success && state.clientName) setSelected(state.clientName);
  }

  const visible = conversions.filter((c) => (c.clientName ?? NO_CLIENT) === selected);
  // Cenários novos entram marcados: guardamos só os que o usuário desmarcou.
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  const chosen = visible.filter((c) => !unchecked.has(c.id)).map((c) => c.id);
  const toggle = (id: string) =>
    setUnchecked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);

      return next;
    });
  const toggleAll = () =>
    setUnchecked((prev) => {
      const next = new Set(prev);
      for (const c of visible) {
        if (chosen.length === visible.length) next.add(c.id);
        else next.delete(c.id);
      }

      return next;
    });

  return (
    <>
      {uploadOpen && (
        <section className={cn(panelSurfaceClass(), "p-5")}>
          <form action={action} className="space-y-4">
            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] md:items-end">
              <div className="space-y-1.5">
                <label htmlFor="rtc-client" className="text-sm font-medium">
                  Cliente
                </label>
                <input
                  id="rtc-client"
                  name="clientName"
                  required
                  maxLength={RTC_2027_MAX_CLIENT_NAME}
                  list="rtc-clients"
                  autoComplete="off"
                  defaultValue={state.clientName}
                  className={fieldClass}
                />
                <datalist id="rtc-clients">
                  {clients
                    .filter((c) => c !== NO_CLIENT)
                    .map((c) => (
                      <option key={c} value={c} />
                    ))}
                </datalist>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="rtc-files" className="text-sm font-medium">
                  XMLs do cenário
                </label>
                <input
                  id="rtc-files"
                  type="file"
                  name="files"
                  multiple
                  required
                  accept=".xml,application/xml,text/xml"
                  className="block w-full text-sm text-muted-foreground file:mr-3 file:h-9 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:text-sm file:text-foreground"
                />
              </div>
              <Button type="submit" disabled={pending} className="h-9">
                {pending ? "Convertendo…" : "Converter"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              A cadeia completa: Remessa, Retorno, Venda e Devolução (a Remessa e o Retorno podem se
              repetir) e, se houver, os CT-e. Até 20 XMLs. A assinatura original deixa de valer no XML convertido: use só para teste.
            </p>
            {state.error && (
              <div role="alert" className="space-y-1 text-sm text-destructive">
                <p>{toUserFacingError(state.error)}</p>
                {state.details && state.details.length > 0 && (
                  <ul className="list-disc pl-5 text-xs">
                    {state.details.map((detail) => (
                      <li key={detail}>{detail}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {state.success && (
              <p role="status" className="text-sm text-success">
                Lote de {state.clientName} convertido
              </p>
            )}
          </form>
        </section>
      )}

      <section className={cn(panelSurfaceClass(), "flex flex-col")}>
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div className="flex items-center gap-3">
            <label htmlFor="rtc-client-filter" className="text-sm font-medium">
              Cenários de
            </label>
            <select
              id="rtc-client-filter"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              disabled={clients.length === 0}
              className={cn(fieldClass, "w-64")}
            >
              {clients.length === 0 && <option value={NO_CLIENT}>Nenhum cliente</option>}
              {clients.map((c) => (
                <option key={c} value={c}>
                  {c === NO_CLIENT ? "Sem cliente (lotes antigos)" : c}
                </option>
              ))}
            </select>
            <span className="text-xs tabular-nums text-muted-foreground">
              {visible.length} {visible.length === 1 ? "lote" : "lotes"}
            </span>
          </div>
          {visible.length > 0 && (
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  checked={chosen.length === visible.length}
                  onChange={toggleAll}
                />
                Todos
              </label>
              {selected !== NO_CLIENT && (
                <DownloadSelected
                  clientName={selected}
                  ids={chosen}
                  all={chosen.length === visible.length}
                />
              )}
            </div>
          )}
        </header>

        {visible.length === 0 ? (
          <p className="px-5 py-8 text-sm text-muted-foreground">Nenhum lote convertido ainda</p>
        ) : (
          <ol className="divide-y divide-border">
            {visible.map((conversion) => (
              <ConversionRow
                key={conversion.id}
                conversion={conversion}
                checked={!unchecked.has(conversion.id)}
                onToggle={() => toggle(conversion.id)}
              />
            ))}
          </ol>
        )}
      </section>
    </>
  );
}

/** Clientes do mais recente para o mais antigo (a lista já vem por data, decrescente). */
function clientsOf(conversions: Rtc2027ConversionDto[]): string[] {
  return [...new Set(conversions.map((c) => c.clientName ?? NO_CLIENT))];
}

function DownloadSelected({
  clientName,
  ids,
  all,
}: {
  clientName: string;
  ids: string[];
  all: boolean;
}) {
  const [pending, startTransition] = useTransition();

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending || ids.length === 0}
      onClick={() =>
        startTransition(async () => {
          try {
            await downloadFromApi(
              rtc2027ExportPath(clientName, all ? undefined : ids),
              `rtc2027-${clientName}.zip`,
            );
          } catch (e) {
            toast.error(
              toUserFacingError(e instanceof Error ? e.message : undefined, {
                fallback: "Não foi possível baixar os XMLs. Tente novamente.",
              }),
            );
          }
        })
      }
    >
      <Download className="mr-1.5 size-4" />
      {pending
        ? "Preparando…"
        : all
          ? "Baixar todos os convertidos"
          : `Baixar ${ids.length} selecionado(s)`}
    </Button>
  );
}

function ConversionRow({
  conversion,
  checked,
  onToggle,
}: {
  conversion: Rtc2027ConversionDto;
  checked: boolean;
  onToggle: () => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = conversion.documents.find((d) => d.id === openId);

  return (
    <li className="space-y-3 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
          <input
            type="checkbox"
            checked={checked}
            onChange={onToggle}
            aria-label="Incluir no download"
            className="self-center"
          />
          <span className="font-medium tabular-nums">
            {dateTime.format(new Date(conversion.createdAt))}
          </span>
          <span className="text-xs text-muted-foreground">{conversion.ntVersion}</span>
        </label>
        <DeleteScenario id={conversion.id} />
      </div>

      <ol className="flex flex-wrap items-center gap-y-2" aria-label="Cadeia do cenário">
        {conversion.documents.map((doc, index) => (
          <li key={doc.id} className="flex items-center">
            {index > 0 && <span aria-hidden className="mx-1.5 h-px w-4 bg-border" />}
            <button
              type="button"
              aria-expanded={doc.id === openId}
              onClick={() => setOpenId(doc.id === openId ? null : doc.id)}
              className={cn(
                "flex h-8 items-center gap-2 rounded-md border px-3 text-sm transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                doc.id === openId
                  ? "border-accent bg-muted text-foreground"
                  : "border-border bg-background text-foreground hover:bg-muted",
              )}
            >
              {doc.tipo}
              <span className="font-mono text-xs text-muted-foreground">{doc.chave.slice(-6)}</span>
              {doc.avisos.length > 0 && (
                <AlertTriangle
                  className="size-3.5 text-warning"
                  aria-label={`${doc.avisos.length} aviso(s)`}
                />
              )}
            </button>
          </li>
        ))}
      </ol>

      {open && <DocumentDetail conversionId={conversion.id} doc={open} />}
    </li>
  );
}

/** Apagar é definitivo: pede confirmação na própria linha antes de enviar. */
function DeleteScenario({ id }: { id: string }) {
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();

  if (!confirming) {
    return (
      <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(true)}>
        <Trash2 className="mr-1.5 size-4" />
        Apagar
      </Button>
    );
  }

  return (
    <span className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">Apagar este cenário?</span>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const { error } = await apagarCenarioRtc2027Action(id);
            if (error) toast.error(toUserFacingError(error));
            setConfirming(false);
          })
        }
      >
        {pending ? "Apagando…" : "Apagar"}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={pending}
        onClick={() => setConfirming(false)}
      >
        Cancelar
      </Button>
    </span>
  );
}

function DocumentDetail({ conversionId, doc }: { conversionId: string; doc: Rtc2027DocumentDto }) {
  return (
    <div className="space-y-3 rounded-lg border border-border bg-background p-4">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <span className="font-medium">{doc.tipo}</span>
        <span className="font-mono text-xs text-muted-foreground">{doc.chave}</span>
        <span className="flex items-center gap-2 text-muted-foreground">
          Original
          <XmlLinkPair
            label={`Original ${doc.tipo}`}
            hrefs={rtc2027XmlHref(conversionId, doc.id, "original")}
            compact
          />
        </span>
        <span className="flex items-center gap-2 text-muted-foreground">
          Convertido
          <XmlLinkPair
            label={`RTC 2027 ${doc.tipo}`}
            hrefs={rtc2027XmlHref(conversionId, doc.id, "converted")}
            compact
          />
        </span>
      </div>

      <table className="w-full max-w-2xl border-collapse text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted-foreground">
            <th className="py-1.5 pr-4 font-medium">Campo</th>
            <th className="py-1.5 pr-4 text-right font-medium">Antes</th>
            <th className="py-1.5 text-right font-medium">Depois</th>
          </tr>
        </thead>
        <tbody>
          {doc.campos.map((campo) => {
            const changed = campo.antes !== campo.depois;

            return (
              <tr key={campo.campo} className="border-b border-border/60 last:border-0">
                <td className="py-1.5 pr-4">{campo.campo}</td>
                <td className="py-1.5 pr-4 text-right font-mono tabular-nums text-muted-foreground">
                  {campo.antes}
                </td>
                <td
                  className={cn(
                    "py-1.5 text-right font-mono tabular-nums",
                    changed ? "font-medium text-foreground" : "text-muted-foreground",
                  )}
                >
                  {changed && (
                    <span
                      aria-label="alterado"
                      className="mr-2 inline-block size-1.5 rounded-full bg-accent align-middle"
                    />
                  )}
                  {campo.depois}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {doc.avisos.length > 0 && (
        <ul className="space-y-1 text-sm text-warning">
          {doc.avisos.map((aviso) => (
            <li key={aviso} className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {aviso}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

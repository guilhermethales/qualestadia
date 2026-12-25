"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Partes de cliente dos filtros. Sem JavaScript, o painel continua um <form method="get"> com botão, e
 * os filtros rápidos são links; com ele, marcar aplica na hora (no computador) e o celular abre o painel
 * numa gaveta.
 */

const DRAWER_ID = "todos-os-filtros";

/** Controle que aplicou o filtro, para devolver o foco a ele no formulário novo. */
let pendingFocus: { name: string; value: string } | undefined;

/** Monta a URL normalizada (`?f=a,b&ate=10`, tokens em ordem) e navega sem recarregar. */
export function FilterForm({ children, className }: { children: React.ReactNode; className?: string }) {
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  // O formulário remonta depois de aplicar (a `key` muda com os filtros): o foco volta ao mesmo controle.
  useEffect(() => {
    const target = pendingFocus;
    pendingFocus = undefined;
    if (!target || !ref.current) return;
    const input = [...ref.current.querySelectorAll<HTMLInputElement>(`input[name="${target.name}"]`)].find((i) => i.value === target.value);
    input?.focus();
  }, []);
  const apply = (form: HTMLFormElement) => {
    const data = new FormData(form);
    const q = new URLSearchParams();
    const tokens = data.getAll("f").map(String).sort();
    if (tokens.length) q.set("f", tokens.join(","));
    const ate = String(data.get("ate") ?? "");
    if (ate) q.set("ate", ate);
    router.push(`/hospedagens${q.size ? `?${q}` : ""}`, { scroll: false });
  };
  return (
    <form
      ref={ref}
      method="get"
      action="/hospedagens"
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        e.currentTarget.closest("dialog")?.close();
        apply(e.currentTarget);
      }}
      onChange={(e) => {
        // Na gaveta do celular, espera o botão; no painel ao lado da lista, aplica na hora.
        if (e.currentTarget.closest("dialog")?.open) return;
        if (e.target instanceof HTMLInputElement) pendingFocus = { name: e.target.name, value: e.target.value };
        apply(e.currentTarget);
      }}
    >
      {children}
    </form>
  );
}

/** Botão "Todos os filtros" do celular: abre a gaveta com o painel inteiro. */
export function FilterDrawerButton({ active, className }: { active: number; className: string }) {
  return (
    // Link para a gaveta: sem JavaScript, o `:target` a mostra (globals.css); com ele, abre como modal.
    <a
      href={`#${DRAWER_ID}`}
      role="button"
      className={className}
      aria-haspopup="dialog"
      onClick={(e) => {
        const dialog = document.getElementById(DRAWER_ID) as HTMLDialogElement | null;
        if (!dialog) return;
        e.preventDefault();
        dialog.showModal();
      }}
    >
      Todos os filtros{active > 0 ? ` (${active})` : ""}
    </a>
  );
}

/**
 * No computador, o painel fica ao lado da lista; no celular, é uma gaveta (`<dialog>`) que o botão abre.
 * O mesmo painel nos dois: fechado, o <dialog> some só abaixo de `md`.
 */
export function FilterDrawer({ children }: { children: React.ReactNode }) {
  return (
    <dialog
      id={DRAWER_ID}
      aria-label="Filtros"
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto bg-surface p-4 text-ink backdrop:bg-black/40 md:static md:block md:h-auto md:w-auto md:overflow-visible md:bg-transparent md:p-0"
    >
      <div className="mb-3 flex items-center justify-between md:hidden">
        <p className="text-lg font-semibold">Filtros</p>
        <button
          type="button"
          onClick={(e) => e.currentTarget.closest("dialog")?.close()}
          className="rounded-lg border border-line bg-paper px-3 py-1.5 text-sm"
        >
          Fechar
        </button>
      </div>
      {children}
    </dialog>
  );
}

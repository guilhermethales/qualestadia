import Link from "next/link";
import { ateLugar, type Place } from "@qe/domain";
import type { CompareRow, ProfileDuel } from "@/lib/comparison";
import { FactTable } from "./editorial";

/** Blocos das páginas de comparação (`content/<destino>/comparacoes/`). */

export function ChooseCards({ sides }: { sides: { name: string; chooseIf: string[] }[] }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {sides.map((s) => (
        <div key={s.name} className="rounded-xl border border-line bg-paper p-5">
          <h3 className="font-serif text-xl font-semibold">Escolha {s.name} se você…</h3>
          <ul className="mt-3 list-disc space-y-2 pl-5">{s.chooseIf.map((c) => <li key={c}>{c}</li>)}</ul>
        </div>
      ))}
    </div>
  );
}

/** Texto escrito primeiro, números dos dados depois, na mesma tabela. */
export function SideBySide({ names, written, computed, caption }: { names: string[]; written: CompareRow[]; computed: CompareRow[]; caption: string }) {
  return (
    <FactTable
      caption={caption}
      minWidth={names.length > 2 ? `${names.length * 200}px` : "640px"}
      columns={["", ...names]}
      rows={[...written, ...computed].map((r) => ({ key: r.label, head: r.label, cells: r.values.map((v) => (v === "Fora do guia" || v.startsWith("A confirmar") ? <span key={v} className="text-muted">{v}</span> : v)) }))}
    />
  );
}

function Score({ value, evidence, wins }: { value: number | undefined; evidence: string; wins: boolean }) {
  return (
    <div className="space-y-1">
      <span className="flex items-center gap-2 whitespace-nowrap">
        <span className={`w-14 tabular-nums ${wins ? "font-semibold" : ""}`}>{value === undefined ? "Sem nota" : `${value}/10`}</span>
        {value !== undefined && (
          <span aria-hidden className="h-2 w-20 overflow-hidden rounded-r bg-accent-soft">
            <span className="block h-full rounded-r bg-accent" style={{ width: `${value * 10}%` }} />
          </span>
        )}
      </span>
      <span className="block text-xs text-muted">{evidence}</span>
    </div>
  );
}

/** "Super trunfo" dos dois lados: mesma conta, mesma âncora. */
export function DuelTable({ rows, names, caption }: { rows: ProfileDuel[]; names: [string, string]; caption: string }) {
  return (
    <FactTable
      caption={caption}
      minWidth="760px"
      columns={["Perfil", ...names, "Leva vantagem"]}
      rows={rows.map((r) => ({
        key: r.profile,
        head: <>{r.profile}<span className="block text-xs font-normal text-muted">{r.criterion}</span></>,
        cells: [
          <Score key="a" value={r.scores[0]} evidence={r.evidence[0]} wins={r.winner === 0} />,
          <Score key="b" value={r.scores[1]} evidence={r.evidence[1]} wins={r.winner === 1} />,
          r.winner === undefined ? <span key="w" className="text-muted">Falta dado</span> : r.winner === "tie" ? "Empate" : <strong key="w">{names[r.winner]}</strong>,
        ],
      }))}
    />
  );
}

export function duelNote(anchor: Place | undefined): string {
  return `A nota diz quantas, de cada 10 hospedagens do lado, atendem ao perfil.${anchor ? ` A caminhada conta ${ateLugar(anchor)} para os dois.` : ""} Só vale o que está confirmado.`;
}

export interface ComparisonCard {
  slug: string;
  title: string;
  description: string;
  label: string;
  sides: { name: string; count?: number }[];
}

export function ComparisonCards({ items }: { items: ComparisonCard[] }) {
  return <TextCards items={items.map((c) => ({ href: `/comparacoes/${c.slug}`, kicker: c.sides.length === 2 ? c.sides.map((s) => s.name).join(" × ") : c.label, title: c.title, description: c.description }))} />;
}

/** Artigos com `opiniao: true`, na mesma seção das comparações. */
export function OpinionCards({ items }: { items: { slug: string; title: string; description: string }[] }) {
  return <TextCards items={items.map((a) => ({ href: `/guia/${a.slug}`, kicker: "Opinião", title: a.title, description: a.description }))} />;
}

function TextCards({ items }: { items: { href: string; kicker: string; title: string; description: string }[] }) {
  return (
    <ul className="grid gap-4 md:grid-cols-2">
      {items.map((c) => (
        <li key={c.href} className="relative flex flex-col gap-2 rounded-xl border border-line bg-paper p-5">
          <p className="text-sm text-brand">{c.kicker}</p>
          <h3 className="font-serif text-xl leading-snug font-semibold">
            <Link href={c.href} className="after:absolute after:inset-0 hover:underline">{c.title}</Link>
          </h3>
          <p className="text-sm text-muted">{c.description}</p>
        </li>
      ))}
    </ul>
  );
}

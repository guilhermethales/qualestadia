import Image from "next/image";
import { skipOptimizer } from "@/lib/images";
import Link from "next/link";
import type { TourKind } from "@qe/content";
import { formatDate } from "@/lib/format";
import { eventDates, DIFFICULTY_LABEL, TOUR_KIND_LABEL } from "@/lib/tours";
import { FactTable } from "./editorial";
import { PhotoCredit, type CityPhoto } from "./guide-home";
import { TourIcon } from "./guide-icons";

/** Blocos das páginas de passeio (`content/<destino>/passeios/`). */

export interface TourSheet {
  duracao: string;
  como_chegar: string;
  entrada: string;
  horario: string;
  bom_para: string;
  se_chover: string;
  conferido_em: string;
}

export interface TourTrail {
  distancia_km: number;
  percurso: string;
  subida_m?: number;
  dificuldade: keyof typeof DIFFICULTY_LABEL;
  situacao: string;
  fonte: { titulo: string; url: string };
}

export interface TourCard {
  slug: string;
  nome: string;
  tipo: TourKind;
  description: string;
  foto?: CityPhoto;
  ficha: TourSheet;
  trilha?: TourTrail;
  evento?: { de: string; ate: string };
}

const km = (n: number) => `${n.toLocaleString("pt-BR")} km`;

export function TourSheetList({ sheet }: { sheet: TourSheet }) {
  const items = [
    ["Quanto tempo leva", sheet.duracao],
    ["Como chegar", sheet.como_chegar],
    ["Horário", sheet.horario],
    ["Entrada", sheet.entrada],
    ["Bom para", sheet.bom_para],
    ["Dá para ir com chuva?", sheet.se_chover],
  ] as const;
  return (
    <div className="space-y-2">
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map(([label, value]) => (
          <div key={label} className="rounded-xl border border-line bg-paper p-4">
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="mt-1 font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted">Conferido nas fontes em {formatDate(sheet.conferido_em)}. Horário e acesso mudam: confirme antes de ir.</p>
    </div>
  );
}

export function TrailFacts({ trail }: { trail: TourTrail }) {
  return (
    <div className="space-y-3">
      <div role="note" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
        <p className="font-semibold">Antes de ir</p>
        <p className="mt-1">{trail.situacao}</p>
      </div>
      <FactTable
        caption="Dados da trilha"
        minWidth="320px"
        columns={["Dado", "Valor"]}
        rows={[
          { key: "d", head: "Distância", cells: [`${km(trail.distancia_km)} (${trail.percurso})`] },
          ...(trail.subida_m === undefined ? [] : [{ key: "s", head: "Subida", cells: [`${trail.subida_m} m`] }]),
          { key: "f", head: "Dificuldade", cells: [DIFFICULTY_LABEL[trail.dificuldade]] },
          { key: "o", head: "Fonte dos dados", cells: [<a key="a" href={trail.fonte.url} className="underline">{trail.fonte.titulo}</a>] },
        ]}
      />
    </div>
  );
}

export function TourCards({ items }: { items: TourCard[] }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((t) => (
        <li key={t.slug} className="relative flex flex-col overflow-hidden rounded-xl border border-line bg-paper">
          <div className={`relative grid place-items-center bg-accent-soft text-accent ${t.evento && !t.foto ? "py-8" : "aspect-[4/3]"}`}>
            {t.foto ? <Image src={t.foto.arquivo} unoptimized={skipOptimizer(t.foto.arquivo)} alt={t.foto.alt} fill sizes="(min-width: 1024px) 360px, (min-width: 640px) 50vw, 100vw" className="object-cover" /> : t.evento ? <p className="font-serif text-2xl font-semibold">{eventDates(t.evento)}</p> : <TourIcon kind={t.tipo} />}
          </div>
          <div className="flex flex-1 flex-col gap-2 p-4">
            <p className="flex items-center gap-2 text-sm text-brand"><TourIcon kind={t.tipo} />{TOUR_KIND_LABEL[t.tipo]}</p>
            <h3 className="font-serif text-xl leading-snug font-semibold">
              <Link href={`/o-que-fazer/${t.slug}`} className="after:absolute after:inset-0 hover:underline">{t.nome}</Link>
            </h3>
            <p className="text-sm text-muted">{t.description}</p>
            <p className="mt-auto border-t border-line pt-2 text-sm"><span className="text-muted">Tempo:</span> {t.ficha.duracao}</p>
            {t.foto && <p className="relative z-10 text-xs text-muted"><PhotoCredit photo={t.foto} /></p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function TrailTable({ items, caption }: { items: TourCard[]; caption: string }) {
  return (
    <FactTable
      caption={caption}
      minWidth="900px"
      columns={["Trilha", "Distância", "Dificuldade", "Subida", "Tempo", "Situação do acesso"]}
      rows={items.flatMap((t) => (t.trilha ? [{
        key: t.slug,
        head: <Link href={`/o-que-fazer/${t.slug}`} className="hover:underline">{t.nome}</Link>,
        cells: [`${km(t.trilha.distancia_km)} (${t.trilha.percurso})`, DIFFICULTY_LABEL[t.trilha.dificuldade], t.trilha.subida_m === undefined ? "Sem dado" : `${t.trilha.subida_m} m`, t.ficha.duracao, t.trilha.situacao],
      }] : []))}
    />
  );
}

export function TourTable({ items, caption }: { items: TourCard[]; caption: string }) {
  return (
    <FactTable
      caption={caption}
      minWidth="1000px"
      columns={["Passeio", "Tempo", "Como chegar", "Horário", "Entrada", "Com chuva?", "Bom para"]}
      rows={items.map((t) => ({
        key: t.slug,
        head: <Link href={`/o-que-fazer/${t.slug}`} className="hover:underline">{t.nome}</Link>,
        cells: [t.ficha.duracao, t.ficha.como_chegar, t.ficha.horario, t.ficha.entrada, t.ficha.se_chover, t.ficha.bom_para],
      }))}
    />
  );
}

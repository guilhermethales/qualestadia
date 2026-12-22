import Link from "next/link";
import type { Arrival } from "@qe/content";
import { TRANSPORT_LABEL } from "@/lib/arrival";
import { plural } from "@/lib/format";
import { FactTable } from "./editorial";
import { TransportIcon } from "./guide-icons";

/** Blocos da página "Como chegar" (`content/<destino>/como-chegar.mdx`), iguais para todos os destinos. */

const km = (n: number) => `${n.toLocaleString("pt-BR")} km`;

function Mode({ mode, children }: { mode: Arrival["origens"][number]["melhor"]["meio"]; children?: React.ReactNode }) {
  return <span className="flex items-center gap-2"><span className="text-accent"><TransportIcon mode={mode} /></span>{children ?? TRANSPORT_LABEL[mode]}</span>;
}

export function OriginTable({ items, city }: { items: Arrival["origens"]; city: string }) {
  const car = items.some((o) => o.carro);
  const bus = items.some((o) => o.onibus);
  return (
    <FactTable
      caption={`Distância e tempo de viagem até ${city}, por cidade de origem`}
      minWidth="760px"
      columns={["Saindo de", "Distância", ...(car ? ["De carro", "Estradas"] : []), ...(bus ? ["De ônibus"] : []), "Melhor jeito"]}
      rows={items.map((o) => ({
        key: o.cidade,
        head: o.cidade,
        cells: [
          km(o.distancia_km),
          ...(car ? [o.carro?.tempo ?? "—", o.carro?.estradas ?? "—"] : []),
          ...(bus ? [o.onibus ? `${o.onibus.tempo}, até ${o.onibus.desembarque}` : "—"] : []),
          <Mode key="m" mode={o.melhor.meio} />,
        ],
      }))}
    />
  );
}

function Facts({ items }: { items: [string, string | undefined][] }) {
  return (
    <dl className="space-y-1 text-sm">
      {items.map(([label, value]) => value && (
        <div key={label}><dt className="inline font-semibold">{label}: </dt><dd className="inline">{value}</dd></div>
      ))}
    </dl>
  );
}

function Caution({ text }: { text: string }) {
  return <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{text}</p>;
}

/** Passo a passo de uma origem: carro de um lado, ônibus do outro. */
export function OriginGuide({ origin: { cidade, melhor, carro, onibus }, city }: { origin: Arrival["origens"][number]; city: string }) {
  return (
    <article className="space-y-4 rounded-xl border border-line bg-paper p-5">
      <div className="space-y-1">
        <h3 className="font-serif text-xl font-semibold">{cidade} a {city}</h3>
        <p><strong className="font-semibold">Melhor jeito: {TRANSPORT_LABEL[melhor.meio].toLowerCase()}.</strong> {melhor.motivo}</p>
      </div>
      <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
        {carro && (
          <div className="space-y-3">
            <h4 className="font-semibold"><Mode mode="carro">De carro: {carro.tempo}</Mode></h4>
            <ol className="list-decimal space-y-1 pl-5">{carro.passos.map((p) => <li key={p}>{p}</li>)}</ol>
            <Facts items={[["Pedágio", carro.pedagios]]} />
            {carro.atencao && <Caution text={carro.atencao} />}
          </div>
        )}
        {onibus && (
          <div className="space-y-3">
            <h4 className="font-semibold"><Mode mode="onibus">De ônibus: {onibus.tempo}</Mode></h4>
            <Facts items={[["Empresa", onibus.empresa], ["Embarque", onibus.embarque], ["Desembarque", onibus.desembarque], ["Saídas", onibus.saidas]]} />
            {onibus.atencao && <Caution text={onibus.atencao} />}
          </div>
        )}
      </div>
    </article>
  );
}

export function LastLegTable({ leg, city }: { leg: NonNullable<Arrival["trecho_final"]>; city: string }) {
  return (
    <FactTable
      caption={`Como ir de ${leg.de} a ${city}`}
      minWidth="820px"
      columns={["Opção", "Tempo", "Saídas", "Onde embarcar", "Bom para"]}
      rows={leg.opcoes.map((o) => ({ key: o.nome, head: <Mode mode={o.meio}>{o.nome}</Mode>, cells: [o.tempo, o.saidas, o.embarque, o.bom_para] }))}
    />
  );
}

export function AirportTable({ items, city }: { items: Arrival["aeroportos"]; city: string }) {
  return (
    <FactTable
      caption={`Aeroportos para chegar a ${city}`}
      minWidth="720px"
      columns={["Aeroporto", "Distância", "Voos", "Como seguir"]}
      rows={items.map((a) => ({ key: a.codigo, head: `${a.nome} (${a.codigo})`, cells: [km(a.distancia_km), a.voos, a.seguir] }))}
    />
  );
}

/** Hospedagem conforme a chegada; a contagem sai dos dados publicados. */
export function StayByArrival({ items }: { items: { arrival: string; reason: string; href: string; label: string; count: number }[] }) {
  return (
    <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {items.map((s) => (
        <li key={s.arrival} className="relative flex flex-col gap-2 rounded-xl border border-line bg-paper p-5 hover:border-accent">
          <h3 className="font-serif text-xl font-semibold">{s.arrival}</h3>
          <p className="text-sm text-muted">{s.reason}</p>
          <p className="mt-auto border-t border-line pt-2 text-sm">
            <Link href={s.href} className="underline after:absolute after:inset-0">{s.label}</Link> ({plural(s.count, "hospedagem", "hospedagens")})
          </p>
        </li>
      ))}
    </ul>
  );
}

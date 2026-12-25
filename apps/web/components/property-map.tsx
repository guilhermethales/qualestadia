"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import type { PlaceKind } from "@qe/domain";
import type { MapPoint } from "@/lib/guide-overview";
import { PlaceIcon } from "./guide-icons";

export interface MapAnchor {
  name: string;
  kind: PlaceKind;
  lat: number;
  lng: number;
  /** Página do lugar: o nome vira link na legenda e no balão do marcador. */
  href?: string;
}

/** O primeiro lado usa a cor do tema; o segundo e "nos dois" têm cor própria. */
const GROUP_COLORS: (string | undefined)[] = [undefined, "#c07f10", "#8a6fc4"];

const ANCHOR_BADGE = "flex size-9 items-center justify-center rounded-full border-2 border-paper bg-brand text-white shadow-md";

/** Contorno de uma região (MultiPolygon do GeoJSON: [lng, lat]). */
export type MapArea = number[][][][];

/**
 * Mapa das hospedagens com localização exata (Leaflet + OpenStreetMap). A biblioteca e as imagens do
 * mapa só carregam quando a seção chega perto da tela. O mesmo conteúdo está em texto na página.
 * Na ficha: `highlight` (a hospedagem, com localização exata) ou `area` (o contorno da região, quando a
 * localização é aproximada: sem ponto, ADR-0019).
 */
export function PropertyMap({ points, anchors, label, fit, groups, highlight, area, areaLabel, height = 420 }: {
  points: MapPoint[];
  anchors: MapAnchor[];
  label: string;
  fit?: boolean;
  /** Nomes dos lados de uma comparação; cada ponto diz o seu em `group`. */
  groups?: string[];
  highlight?: { name: string; lat: number; lng: number };
  area?: MapArea;
  /** Legenda do contorno ("Região Canjica e Parque das Abelhas"). */
  areaLabel?: string;
  height?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const legend = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let cancelled = false;
    let cleanup: (() => void) | undefined;

    async function draw(node: HTMLDivElement) {
      const L = await import("leaflet");
      if (cancelled) return;
      const css = getComputedStyle(node);
      const color = (name: string) => css.getPropertyValue(name).trim();
      const map = L.map(node, { scrollWheelZoom: true });
      cleanup = () => map.remove();
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(map);

      for (const p of points) {
        // Nome vem de anúncio de terceiros: entra como texto, nunca como HTML.
        const popup = document.createElement("div");
        const link = document.createElement("a");
        link.href = `/hospedagem/${p.slug}`;
        link.textContent = p.name;
        popup.append(link);
        if (p.walkMin !== undefined && anchors[0]) {
          const walk = document.createElement("p");
          walk.textContent = `${p.walkMin} min a pé: ${anchors[0].name}`;
          popup.append(walk);
        }
        const tip = document.createElement("span");
        tip.textContent = p.name;
        L.circleMarker([p.lat, p.lng], { radius: 7, weight: 2, color: color("--qe-paper"), fillColor: GROUP_COLORS[p.group ?? 0] ?? color("--qe-accent"), fillOpacity: 1 })
          .bindTooltip(tip)
          .bindPopup(popup)
          .addTo(map);
      }
      const icons = legend.current?.querySelectorAll("[data-anchor-icon] svg");
      for (const [i, a] of anchors.entries()) {
        const name = document.createElement("span");
        name.textContent = a.name;
        // O marcador usa o mesmo desenho da legenda.
        const badge = document.createElement("span");
        badge.className = ANCHOR_BADGE;
        const icon = icons?.[i]?.cloneNode(true);
        if (icon) badge.append(icon);
        const marker = L.marker([a.lat, a.lng], { icon: L.divIcon({ html: badge, className: "", iconSize: [36, 36] }), alt: a.name, zIndexOffset: 1000 })
          .bindTooltip(name, { permanent: i === 0, direction: "top", offset: [0, -18] })
          .addTo(map);
        if (a.href) {
          const link = document.createElement("a");
          link.href = a.href;
          link.textContent = a.name;
          marker.bindPopup(link);
        }
      }

      if (highlight) {
        const tip = document.createElement("span");
        tip.textContent = highlight.name;
        L.circleMarker([highlight.lat, highlight.lng], { radius: 11, weight: 3, color: color("--qe-paper"), fillColor: color("--qe-accent"), fillOpacity: 1 })
          .bindTooltip(tip, { permanent: true, direction: "right", offset: [12, 0] })
          .addTo(map);
      }
      let shape: import("leaflet").Polygon | undefined;
      if (area) {
        const latLngs = area.map((poly) => poly.map((ring) => ring.map(([lng, lat]) => [lat!, lng!] as [number, number])));
        shape = L.polygon(latLngs, { color: color("--qe-accent"), weight: 2, fillColor: color("--qe-accent"), fillOpacity: 0.15 }).addTo(map);
      }

      const main = anchors[0];
      if (shape) map.fitBounds(shape.getBounds(), { padding: [24, 24], maxZoom: 16 });
      else if (highlight) {
        const near = main ? [[main.lat, main.lng] as [number, number]] : [];
        map.fitBounds(L.latLngBounds([[highlight.lat, highlight.lng], ...near]), { padding: [48, 48], maxZoom: 16 });
      }
      // Sem hospedagem no mapa, os lugares são o assunto: mostra todos.
      else if (!points.length && anchors.length > 1) map.fitBounds(L.latLngBounds(anchors.map((a) => [a.lat, a.lng])), { padding: [40, 40], maxZoom: 15 });
      else if (main && !(fit && points.length)) map.setView([main.lat, main.lng], 15);
      else if (points.length) map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng])), { padding: [32, 32], maxZoom: 16 });
    }

    const seen = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        seen.disconnect();
        void draw(el);
      },
      { rootMargin: "300px" },
    );
    seen.observe(el);
    return () => {
      cancelled = true;
      seen.disconnect();
      cleanup?.();
    };
  }, [points, anchors, fit, highlight, area]);

  return (
    <div className="space-y-3">
      <div ref={box} role="region" aria-label={label} style={{ height }} className="isolate w-full overflow-hidden rounded-xl border border-line bg-accent-soft" />
      <ul ref={legend} aria-label="Legenda do mapa" className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        {highlight && (
          <li className="flex items-center gap-2">
            <span aria-hidden className="size-4 rounded-full border-2 border-paper bg-accent" />
            {highlight.name}
          </li>
        )}
        {area && areaLabel && (
          <li className="flex items-center gap-2">
            <span aria-hidden className="size-4 rounded border-2 border-accent bg-accent-soft" />
            {areaLabel}
          </li>
        )}
        {(groups ?? (points.length ? ["Hospedagem"] : [])).map((g, i) => (
          <li key={g} className="flex items-center gap-2">
            <span aria-hidden className="size-3.5 rounded-full bg-accent" style={GROUP_COLORS[i] ? { background: GROUP_COLORS[i] } : undefined} />
            {g}
          </li>
        ))}
        {anchors.map((a) => (
          <li key={a.name} className="flex items-center gap-2">
            <span data-anchor-icon className="text-brand"><PlaceIcon kind={a.kind} /></span>
            {a.href ? <a href={a.href} className="underline">{a.name}</a> : a.name}
          </li>
        ))}
      </ul>
    </div>
  );
}

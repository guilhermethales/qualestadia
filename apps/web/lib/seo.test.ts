import { EDITOR, guides, team } from "@qe/sites";
import { describe, expect, it } from "vitest";
import { articleGraph } from "@/components/editorial";
import { cityEntity, freeAccess, imageEntity, personEntity, publisherEntity, publisherWithTeam } from "./entities";
import { headingIds } from "./headings";
import { pageMetadata } from "./metadata";
import { eventGraph } from "./season";

const site = guides[0]!;

describe("dados para buscadores e IAs", () => {
  it("mostra a vivência do autor só no guia do destino", () => {
    expect(personEntity(EDITOR, "tiradentes")).toHaveProperty("description");
    expect(personEntity(EDITOR, "sao-miguel-dos-milagres")).not.toHaveProperty("description");
  });
  it("marca como opinião só o que é opinião", () => {
    const base = { title: "T", description: "D", updated: "2026-12-28", sources: [], questions: [], about: {} };
    expect(articleGraph(guides[0]!, "/x", { ...base, opinion: true })[2]).toMatchObject({ genre: "Opinião" });
    expect(articleGraph(guides[0]!, "/x", base)[2]).not.toHaveProperty("genre");
  });

  it("ids de título: sem acento, sem repetir e sem bater com os das seções da página", () => {
    const id = headingIds();
    expect([id("Por que não?"), id("Por que não?"), id("Mapa"), id("???")]).toEqual(["por-que-nao", "por-que-nao-2", "mapa-2", "secao"]);
  });

  it("página indexável não traz robots, para não apagar o noindex do layout; abaixo do mínimo, noindex", () => {
    const meta = { title: "T", description: "D", path: "/x" };
    expect(pageMetadata(site, meta)).not.toHaveProperty("robots");
    expect(pageMetadata(site, { ...meta, indexable: false }).robots).toEqual({ index: false, follow: true });
    expect(pageMetadata(site, meta).alternates).toEqual({ canonical: "/x" });
  });

  it("organização com o mesmo @id em todos os guias; cidade só ganha sameAs quando há", () => {
    expect(new Set(guides.map((g) => publisherEntity(g)["@id"])).size).toBe(1);
    expect(cityEntity(site, "X")).not.toHaveProperty("sameAs");
  });

  it("artigo é assinado por uma pessoa com perfil público, a mesma do Sobre em todos os guias", () => {
    const article = (g: typeof site) => articleGraph(g, "/x", { title: "T", description: "D", updated: "2026-12-28", sources: [], questions: [], about: {} })[2];
    for (const g of guides) expect(article(g)).toMatchObject({ author: { "@type": "Person", name: EDITOR.name, sameAs: [EDITOR.linkedin] } });
    expect(new Set(team.map((p) => personEntity(p)["@id"])).size).toBe(team.length);
    expect(publisherWithTeam(site).member).toContainEqual(personEntity(EDITOR));
  });

  it("entrada em parte paga não vira gratuita nem paga", () => {
    expect([freeAccess("Gratuita na vila"), freeAccess("Paga"), freeAccess("Em parte paga")]).toEqual([true, false, undefined]);
  });

  it("foto leva autor, aviso de direitos e licença; domínio público ganha a marca da Creative Commons", () => {
    const photo = { arquivo: "/fotos/tiradentes/capela-de-sao-francisco-de-paula.jpg", largura: 2000, altura: 1500, credito: "Ana", licenca: "CC BY-SA 4.0", licenca_url: "https://creativecommons.org/licenses/by-sa/4.0/", fonte: "https://commons.wikimedia.org/wiki/File:Y.jpg" };
    expect(imageEntity(site, photo)).toMatchObject({ creator: { "@type": "Person", name: "Ana" }, creditText: "Ana", copyrightNotice: "Ana", license: photo.licenca_url, acquireLicensePage: photo.fonte });
    const pd = imageEntity(site, { ...photo, licenca: "Domínio público", licenca_url: undefined });
    // A maior versão (ADR-0051), com o tamanho dela, e nunca o original, que não vai ao ar.
    expect(imageEntity(site, photo)).toMatchObject({ contentUrl: expect.stringMatching(/\/fotos\/tiradentes\/capela-de-sao-francisco-de-paula-1280\.webp\?v=\w+$/), width: 1280, height: 960 });
    expect(pd).toMatchObject({ copyrightNotice: "Domínio público", license: "https://creativecommons.org/publicdomain/mark/1.0/" });
  });

  it("só evento com começo e fim vira Event", () => {
    const e = { nome: "Festival", meses: ["julho" as const], quando: "10 a 15 de julho", efeito: "Enche a cidade." };
    expect(eventGraph([e, { ...e, de: "2027-07-10" }, { ...e, de: "2027-07-10", ate: "2027-07-15" }], "X")).toHaveLength(1);
  });
});

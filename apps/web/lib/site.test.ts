import { afterEach, describe, expect, it } from "vitest";
import { getSite } from "@qe/sites";
import { crossSiteUrl } from "./site";

const prev = process.env.QE_ENV;
afterEach(() => {
  if (prev === undefined) delete process.env.QE_ENV;
  else process.env.QE_ENV = prev;
});

describe("crossSiteUrl: links entre o portal e os guias", () => {
  const portal = getSite("portal")!;
  const tiradentes = getSite("tiradentes")!;

  it("staging na Vercel: fica no próprio deploy e troca o site por ?__site=", () => {
    process.env.QE_ENV = "staging";
    const main = { VERCEL: "1", VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "qualestadia.vercel.app" };
    expect(crossSiteUrl(tiradentes, "/", main)).toBe("https://qualestadia.vercel.app/?__site=tiradentes");
    expect(crossSiteUrl(portal, "/destinos/paraty", main)).toBe("https://qualestadia.vercel.app/destinos/paraty?__site=portal");
    const pr = { VERCEL: "1", VERCEL_ENV: "preview", VERCEL_BRANCH_URL: "qualestadia-git-x.vercel.app", VERCEL_URL: "qualestadia-abc.vercel.app" };
    expect(crossSiteUrl(tiradentes, "/", pr)).toBe("https://qualestadia-git-x.vercel.app/?__site=tiradentes");
  });

  it("fora da Vercel: o endereço do site no ambiente", () => {
    process.env.QE_ENV = "staging";
    expect(crossSiteUrl(tiradentes, "/", {})).toBe("https://tiradentes.staging.qualestadia.com.br/");
    process.env.QE_ENV = "production";
    expect(crossSiteUrl(portal, "/", {})).toBe("https://qualestadia.com.br/");
    expect(crossSiteUrl(tiradentes, "/", {})).toBe("https://ondeficaremtiradentes.com.br/");
    expect(crossSiteUrl(getSite("paraty")!, "/", {})).toBe("https://ondeficaremparaty.com.br/");
    expect(crossSiteUrl(getSite("gramado")!, "/", {})).toBe("https://ondeficaremgramado.com.br/");
    expect(crossSiteUrl(getSite("sao-miguel-dos-milagres")!, "/", {})).toBe("https://ondeficaremmilagres.com.br/");
    // Cidade que ainda não abriu na produção: sem endereço.
    expect(crossSiteUrl(getSite("ouro-preto")!, "/", {})).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { analyticsCookieDeletions, parseConsent } from "./consent";

describe("consentimento de cookies", () => {
  it("só aceita as duas escolhas; o resto é como não ter escolhido", () => {
    expect(parseConsent("granted")).toBe("granted");
    expect(parseConsent("denied")).toBe("denied");
    expect(parseConsent("true")).toBeNull();
    expect(parseConsent(null)).toBeNull();
  });

  it("ao retirar o consentimento, apaga só os cookies do Google Analytics", () => {
    const out = analyticsCookieDeletions("_ga=1; qe_site=portal; _ga_ABC=2; _gado=3", "www.qualestadia.com.br");
    expect(new Set(out.map((c) => c.split("=")[0]))).toEqual(new Set(["_ga", "_ga_ABC"]));
    expect(out).toContain("_ga=; path=/; max-age=0; domain=.qualestadia.com.br");
    expect(out).toContain("_ga_ABC=; path=/; max-age=0");
  });
});

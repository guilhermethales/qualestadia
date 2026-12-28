import { describe, expect, it } from "vitest";
import { pageSlugFromReferer, parseDistinctId, parsePageType, parsePosition, parseSessionId, refererHost } from "./outbound";

describe("/ir/: parâmetros do clique", () => {
  it("tipo de página desconhecido ou ausente vira unknown, sem perder o clique", () => {
    expect(parsePageType("collection")).toBe("collection");
    expect(parsePageType("ficha")).toBe("unknown");
    expect(parsePageType(null)).toBe("unknown");
  });

  it("posição: só inteiros positivos; room e lixo viram null", () => {
    expect(parsePosition("3")).toBe(3);
    expect(parsePosition("room")).toBeNull();
    expect(parsePosition("0")).toBeNull();
    expect(parsePosition("-1")).toBeNull();
    expect(parsePosition("99999")).toBeNull();
    expect(parsePosition(null)).toBeNull();
  });

  it("visitante e sessão: valor fora do formato é ignorado", () => {
    expect(parseDistinctId("visitante")).toBe("visitante");
    expect(parseDistinctId("x".repeat(201))).toBeNull();
    expect(parseDistinctId("")).toBeNull();
    expect(parseSessionId("0193f0a0-1111-7abc-8def-0123456789ab")).toBe("0193f0a0-1111-7abc-8def-0123456789ab");
    expect(parseSessionId("0193f0a0-1111-4abc-8def-0123456789ab")).toBeNull();
    expect(parseSessionId(null)).toBeNull();
  });

  it("page_slug só vem do próprio site", () => {
    const host = "tiradentes.localhost:3000";
    expect(pageSlugFromReferer("http://tiradentes.localhost:3000/hospedagem/pousada-x?f=1", host)).toBe("pousada-x");
    expect(pageSlugFromReferer("http://tiradentes.localhost:3000/", host)).toBeNull();
    expect(pageSlugFromReferer("https://google.com/hospedagem/pousada-x", host)).toBeNull();
    expect(pageSlugFromReferer("não é url", host)).toBeNull();
  });

  it("Referer malformado não derruba o redirecionamento", () => {
    expect(refererHost("::::")).toBeNull();
    expect(refererHost("https://google.com/x")).toBe("google.com");
  });
});

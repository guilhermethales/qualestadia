/**
 * Configuração dos sites servidos pela única aplicação Next (ADR-0004).
 * Abrir um destino = um arquivo aqui + data/destinos/<slug>/ + content/<slug>/ + domínio.
 */

export interface SiteTheme {
  /** Cor principal (botões, links). */
  accent: string;
  accentInk: string;
  /** Fundo de destaques suaves (cards de fato). */
  accentSoft: string;
  surface: string;
  paper: string;
  ink: string;
  muted: string;
  border: string;
  brand: string;
}

interface BaseSite {
  slug: string;
  name: string;
  tagline: string;
  /** Hosts por ambiente. Produção vazia = domínio ainda não registrado (não abre ao público). */
  hosts: { production: string[]; staging: string[]; dev: string[] };
  theme: SiteTheme;
}

export interface PortalSite extends BaseSite {
  kind: "portal";
}

/** `section`: só aparece quando o destino tem conteúdo nela (ver `getOpenSections` no web). `stays` = versão publicada. */
export interface NavItem {
  href: string;
  label: string;
  section?: "stays" | "tours" | "comparisons" | "arrival" | "season";
}

export interface GuideSite extends BaseSite {
  kind: "guide";
  /** Slug do destino em data/destinos e content/. */
  destination: string;
  /** Selo de endosso (ADR-0001). */
  endorsement: string;
  nav: NavItem[];
}

export type Site = PortalSite | GuideSite;

const baseTheme: SiteTheme = {
  accent: "#1f4e5f",
  accentInk: "#ffffff",
  accentSoft: "#e1ebec",
  surface: "#f6f1ea",
  paper: "#ffffff",
  ink: "#1c1b19",
  muted: "#5f5a52",
  border: "#e6ddd1",
  brand: "#b3471d",
};

export const portal: PortalSite = {
  kind: "portal",
  slug: "portal",
  name: "Qual Estadia",
  tagline: "Guias locais para escolher onde ficar.",
  hosts: {
    production: ["qualestadia.com.br", "www.qualestadia.com.br"],
    staging: ["staging.qualestadia.com.br"],
    dev: ["localhost", "127.0.0.1"],
  },
  theme: baseTheme,
};

/** Menu único de todos os guias. As seleções ficam dentro de Hospedagens; Como medimos, no rodapé. */
const guideNav: NavItem[] = [
  { href: "/", label: "Onde ficar" },
  { href: "/hospedagens", label: "Hospedagens", section: "stays" },
  { href: "/quando-ir", label: "Quando ir", section: "season" },
  { href: "/o-que-fazer", label: "O que fazer", section: "tours" },
  { href: "/comparacoes", label: "Comparações", section: "comparisons" },
  { href: "/como-chegar", label: "Como chegar", section: "arrival" },
];

export const tiradentes: GuideSite = {
  kind: "guide",
  slug: "tiradentes",
  destination: "tiradentes",
  // Marca local provisória: domínio ainda não registrado (ADR-0001).
  name: "Pousadas de Tiradentes",
  tagline: "Onde ficar em Tiradentes, com a caminhada até o Largo medida pelo trajeto.",
  endorsement: "um guia Qual Estadia",
  hosts: {
    production: [],
    staging: ["tiradentes.staging.qualestadia.com.br"],
    dev: ["tiradentes.localhost"],
  },
  nav: guideNav,
  theme: baseTheme,
};

export const saoMiguelDosMilagres: GuideSite = {
  kind: "guide",
  slug: "sao-miguel-dos-milagres",
  destination: "sao-miguel-dos-milagres",
  name: "Pousadas dos Milagres",
  tagline: "Onde ficar em São Miguel dos Milagres e na Rota Ecológica.",
  endorsement: "um guia Qual Estadia",
  hosts: {
    production: [],
    staging: ["milagres.staging.qualestadia.com.br"],
    dev: ["milagres.localhost"],
  },
  nav: guideNav,
  theme: { ...baseTheme, accent: "#1d5c6e", accentSoft: "#dcecef", brand: "#c0602a" },
};

export const paraty: GuideSite = {
  kind: "guide",
  slug: "paraty",
  destination: "paraty",
  name: "Pousadas de Paraty",
  tagline: "Onde ficar em Paraty, do Centro Histórico às praias de Trindade.",
  endorsement: "um guia Qual Estadia",
  hosts: {
    production: [],
    staging: ["paraty.staging.qualestadia.com.br"],
    dev: ["paraty.localhost"],
  },
  nav: guideNav,
  theme: { ...baseTheme, accent: "#24507a", accentSoft: "#e0e9f2", brand: "#a8512a" },
};

export const gramado: GuideSite = {
  kind: "guide",
  slug: "gramado",
  destination: "gramado",
  name: "Pousadas de Gramado",
  tagline: "Onde ficar em Gramado e Canela, bairro por bairro.",
  endorsement: "um guia Qual Estadia",
  hosts: {
    production: [],
    staging: ["gramado.staging.qualestadia.com.br"],
    dev: ["gramado.localhost"],
  },
  nav: guideNav,
  theme: { ...baseTheme, accent: "#2f5a45", accentSoft: "#e1ece5", brand: "#9c3f2e" },
};

export const sites: Site[] = [portal, tiradentes, saoMiguelDosMilagres, paraty, gramado];
export const guides: GuideSite[] = sites.filter((s): s is GuideSite => s.kind === "guide");

export function getSite(slug: string): Site | undefined {
  return sites.find((s) => s.slug === slug);
}

export function getGuideByDestination(destination: string): GuideSite | undefined {
  return guides.find((g) => g.destination === destination);
}

export type QeEnv = "production" | "staging" | "development";

const QE_ENVS: readonly string[] = ["production", "staging", "development"];

type EnvVars = Record<string, string | undefined>;

/**
 * Ambiente explícito (ADR-0025, ADR-0026). Configuração ambígua derruba o build/requisição em vez de cair em "development":
 * - valor fora de production | staging | development → erro;
 * - na Vercel (VERCEL definido), QE_ENV é obrigatório — sem ele, um deploy público ficaria sem senha e com dados fictícios;
 * - deploy de produção da Vercel (VERCEL_ENV=production) exige QE_ENV=production.
 * Fora da Vercel, sem QE_ENV = development (máquina local).
 */
export function resolveQeEnv(env: EnvVars = process.env): QeEnv {
  const raw = env.QE_ENV || undefined;
  if (raw !== undefined && !QE_ENVS.includes(raw))
    throw new Error(`QE_ENV inválido: "${raw}". Use production, staging ou development.`);
  if (raw === undefined) {
    if (env.VERCEL) throw new Error("QE_ENV é obrigatório nos deploys da Vercel (production ou staging).");
    return "development";
  }
  if (env.VERCEL_ENV === "production" && raw !== "production")
    throw new Error(`Deploy de produção da Vercel com QE_ENV=${raw}. Use QE_ENV=production.`);
  return raw as QeEnv;
}

/** Resolve o site pelo host (sem porta). Desconhecido → undefined. */
export function siteForHost(host: string, env: QeEnv): Site | undefined {
  const h = host.toLowerCase().replace(/:\d+$/, "");
  const key = env === "production" ? "production" : env === "staging" ? "staging" : "dev";
  return sites.find((s) => s.hosts[key].includes(h)) ?? sites.find((s) => s.hosts.dev.includes(h) && env !== "production");
}

/** URL pública do site no ambiente (para canonical, sitemap e links entre domínios). */
export function siteOrigin(site: Site, env: QeEnv): string | undefined {
  if (env === "production") return site.hosts.production[0] ? `https://${site.hosts.production[0]}` : undefined;
  if (env === "staging") return site.hosts.staging[0] ? `https://${site.hosts.staging[0]}` : undefined;
  const port = process.env.PORT ?? "3000";
  return `http://${site.hosts.dev[0]}:${port}`;
}

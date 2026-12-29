/**
 * Configuração dos sites servidos pela única aplicação Next (ADR-0004).
 * Abrir um destino = um arquivo aqui + data/destinos/<slug>/ + content/<slug>/ + domínio.
 */

/** Contato público, um só para o portal e todos os guias. */
export const CONTACT_EMAIL = "contato@qualestadia.com.br";

/** Quem faz os guias: aparece no Sobre, na assinatura dos textos e no `schema.org`. */
export interface TeamMember {
  slug: string;
  name: string;
  role: string;
  /** O que faz no projeto, em uma frase. Só o que é do Qual Estadia. */
  bio: string;
  linkedin: string;
  /** Retrato quadrado em `apps/web/public`. Sem ele, o cartão mostra as iniciais. */
  photo?: string;
  /** Vivência em cada destino, em uma frase verdadeira e confirmada pela pessoa. Só aparece no guia daquele destino. */
  experience?: Record<string, string>;
}

/** Assina os textos de todos os sites. */
export const EDITOR: TeamMember = {
  slug: "gabriel-pires-ramos",
  name: "Gabriel Pires Ramos",
  role: "Produto e conteúdo",
  bio: "Define o que cada guia responde e cuida dos textos e das fontes.",
  linkedin: "https://www.linkedin.com/in/gabriel-pires-ramos/",
  photo: "/fotos/equipe/gabriel-pires-ramos.jpg",
  experience: {
    tiradentes: "Já visitou Tiradentes mais de 30 vezes e fez o próprio casamento na cidade.",
  },
};

export const team: TeamMember[] = [
  EDITOR,
  {
    slug: "guilherme-thales",
    name: "Guilherme Thales",
    role: "Tecnologia",
    bio: "Cuida do site, da coleta dos dados e da medição das caminhadas.",
    linkedin: "https://www.linkedin.com/in/guilherme-thales-7ba642130/",
  },
];

/**
 * Chave do IndexNow, a mesma em todos os sites. Não é segredo: o protocolo exige que fique pública em
 * `/<chave>.txt` de cada domínio (servida pelo `proxy.ts`), para provar quem controla o site.
 */
export const INDEXNOW_KEY = "9e374cdfdd3b31ac274dbea5f1e2c07e";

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
  /** Tag do Google (`GTM-…`), uma por domínio. Só carrega em produção e depois do aceite de cookies (ADR-0035). */
  googleTagId?: string;
}

export interface PortalSite extends BaseSite {
  kind: "portal";
}

/** `section`: só aparece quando o destino tem conteúdo nela (ver `getOpenSections` no web). `stays` = versão publicada. */
export interface NavItem {
  href: string;
  label: string;
  section?: "stays" | "tours" | "comparisons" | "arrival" | "season" | "ranking" | "news";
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
  googleTagId: "GTM-NVQ4ZS39",
  theme: baseTheme,
};

/** Menu único de todos os guias. As seleções ficam dentro de Hospedagens; eventos, trilhas e roteiros, dentro de O que fazer; Como medimos, no rodapé. */
const guideNav: NavItem[] = [
  { href: "/", label: "Onde ficar" },
  { href: "/hospedagens", label: "Hospedagens", section: "stays" },
  { href: "/ranking", label: "Ranking", section: "ranking" },
  { href: "/quando-ir", label: "Quando ir", section: "season" },
  { href: "/o-que-fazer", label: "O que fazer", section: "tours" },
  { href: "/comparacoes", label: "Comparações", section: "comparisons" },
  { href: "/como-chegar", label: "Como chegar", section: "arrival" },
  { href: "/noticias", label: "Notícias", section: "news" },
];

export const tiradentes: GuideSite = {
  kind: "guide",
  slug: "tiradentes",
  destination: "tiradentes",
  // Marca local = domínio (ADR-0001).
  name: "Onde Ficar em Tiradentes",
  tagline: "Onde ficar em Tiradentes, com a caminhada até o Largo medida pelo trajeto.",
  endorsement: "um guia Qual Estadia",
  hosts: {
    production: ["ondeficaremtiradentes.com.br", "www.ondeficaremtiradentes.com.br"],
    staging: ["tiradentes.staging.qualestadia.com.br"],
    dev: ["tiradentes.localhost"],
  },
  googleTagId: "GTM-T2H63TQW",
  nav: guideNav,
  theme: baseTheme,
};

export const saoMiguelDosMilagres: GuideSite = {
  kind: "guide",
  slug: "sao-miguel-dos-milagres",
  destination: "sao-miguel-dos-milagres",
  // Abre em subdomínio do portal (ADR-0044).
  name: "Pousadas dos Milagres",
  tagline: "Onde ficar em São Miguel dos Milagres e na Rota Ecológica.",
  endorsement: "um guia Qual Estadia",
  hosts: {
    production: ["milagres.qualestadia.com.br"],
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
  // Abre em subdomínio do portal (ADR-0044); o domínio registrado é ondeficaremparaty.com.br.
  name: "Onde Ficar em Paraty",
  tagline: "Onde ficar em Paraty, do Centro Histórico às praias de Trindade.",
  endorsement: "um guia Qual Estadia",
  hosts: {
    production: ["paraty.qualestadia.com.br"],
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
  // Abre em subdomínio do portal (ADR-0044); o domínio registrado é ondeficaremgramado.com.br.
  name: "Onde Ficar em Gramado",
  tagline: "Onde ficar em Gramado e Canela, bairro por bairro.",
  endorsement: "um guia Qual Estadia",
  hosts: {
    production: ["gramado.qualestadia.com.br"],
    staging: ["gramado.staging.qualestadia.com.br"],
    dev: ["gramado.localhost"],
  },
  nav: guideNav,
  theme: { ...baseTheme, accent: "#2f5a45", accentSoft: "#e1ece5", brand: "#9c3f2e" },
};

export const ouroPreto: GuideSite = {
  kind: "guide",
  slug: "ouro-preto",
  destination: "ouro-preto",
  name: "Pousadas de Ouro Preto",
  tagline: "Onde ficar em Ouro Preto, ladeira por ladeira.",
  endorsement: "um guia Qual Estadia",
  hosts: {
    production: [],
    staging: ["ouropreto.staging.qualestadia.com.br"],
    dev: ["ouropreto.localhost"],
  },
  nav: guideNav,
  theme: { ...baseTheme, accent: "#7a4a1e", accentSoft: "#f3e8da", brand: "#2f5d50" },
};

export const morroDeSaoPaulo: GuideSite = {
  kind: "guide",
  slug: "morro-de-sao-paulo",
  destination: "morro-de-sao-paulo",
  name: "Pousadas de Morro de São Paulo",
  tagline: "Onde ficar em Morro de São Paulo, da vila à Quarta Praia, Gamboa e Boipeba.",
  endorsement: "um guia Qual Estadia",
  hosts: {
    production: [],
    staging: ["morro.staging.qualestadia.com.br"],
    dev: ["morro.localhost"],
  },
  nav: guideNav,
  theme: { ...baseTheme, accent: "#0f6e78", accentSoft: "#dcf0f1", brand: "#b4532a" },
};

export const angraDosReis: GuideSite = {
  kind: "guide",
  slug: "angra-dos-reis",
  destination: "angra-dos-reis",
  name: "Pousadas de Angra dos Reis",
  tagline: "Onde ficar em Angra dos Reis, do Centro ao Frade e a Mambucaba.",
  endorsement: "um guia Qual Estadia",
  hosts: {
    production: [],
    staging: ["angra.staging.qualestadia.com.br"],
    dev: ["angra.localhost"],
  },
  nav: guideNav,
  theme: { ...baseTheme, accent: "#1f5a8a", accentSoft: "#dfeaf4", brand: "#2f6b4f" },
};

export const ilhaGrande: GuideSite = {
  kind: "guide",
  slug: "ilha-grande",
  destination: "ilha-grande",
  name: "Pousadas da Ilha Grande",
  tagline: "Onde ficar na Ilha Grande, do Abraão às praias sem estrada.",
  endorsement: "um guia Qual Estadia",
  hosts: {
    production: [],
    staging: ["ilhagrande.staging.qualestadia.com.br"],
    dev: ["ilhagrande.localhost"],
  },
  nav: guideNav,
  theme: { ...baseTheme, accent: "#2b6a3f", accentSoft: "#e1f0e4", brand: "#1d5f7a" },
};

export const ilhabela: GuideSite = {
  kind: "guide",
  slug: "ilhabela",
  destination: "ilhabela",
  name: "Pousadas de Ilhabela",
  tagline: "Onde ficar em Ilhabela, da Vila às praias do sul.",
  endorsement: "um guia Qual Estadia",
  hosts: {
    production: [],
    staging: ["ilhabela.staging.qualestadia.com.br"],
    dev: ["ilhabela.localhost"],
  },
  nav: guideNav,
  theme: { ...baseTheme, accent: "#25647a", accentSoft: "#def0f2", brand: "#a5492f" },
};

export const sites: Site[] = [
  portal,
  tiradentes,
  saoMiguelDosMilagres,
  paraty,
  gramado,
  ouroPreto,
  morroDeSaoPaulo,
  angraDosReis,
  ilhaGrande,
  ilhabela,
];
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
 * - o deploy de produção da Vercel aceita QE_ENV=staging: enquanto não há produção, a `main` é o staging (ADR-0025).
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

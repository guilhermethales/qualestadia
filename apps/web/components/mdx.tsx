import { evaluate } from "@mdx-js/mdx";
import * as runtime from "react/jsx-runtime";
import remarkGfm from "remark-gfm";
import type { ComponentType, ReactNode } from "react";
import { headingIds } from "@/lib/headings";
import { BarChart } from "./bar-chart";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type MdxComponents = Record<string, ComponentType<any>>;

/** Tabela do Markdown: rola para o lado no celular, sem empurrar a página. */
function ProseTable({ children }: { children?: React.ReactNode }) {
  return (
    <div role="region" aria-label="Tabela" tabIndex={0} className="qe-table not-prose overflow-x-auto rounded-xl border border-line bg-paper">
      <table className="w-full min-w-[560px] text-left text-sm">{children}</table>
    </div>
  );
}

/** Texto puro de um título, que pode ter negrito ou link dentro. */
function plainText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(plainText).join("");
  return node && typeof node === "object" && "props" in node ? plainText((node.props as { children?: ReactNode }).children) : "";
}

/** Renderiza o corpo MDX (conteúdo do repo, revisado em PR) no servidor. */
export async function Mdx({ source, components = {} }: { source: string; components?: MdxComponents }) {
  const { default: Content } = await evaluate(source, { ...runtime, development: false, remarkPlugins: [remarkGfm] });
  // Endereço próprio em cada título: a busca e as IAs podem apontar para o trecho certo.
  const nextId = headingIds();
  const headings = {
    h2: ({ children }: { children?: ReactNode }) => <h2 id={nextId(plainText(children))}>{children}</h2>,
    h3: ({ children }: { children?: ReactNode }) => <h3 id={nextId(plainText(children))}>{children}</h3>,
  };
  return (
    <div className="qe-prose">
      <Content components={{ table: ProseTable, Grafico: BarChart, ...headings, ...components }} />
    </div>
  );
}

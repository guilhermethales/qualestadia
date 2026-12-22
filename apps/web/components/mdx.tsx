import { evaluate } from "@mdx-js/mdx";
import * as runtime from "react/jsx-runtime";
import remarkGfm from "remark-gfm";
import type { ComponentType } from "react";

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

/** Renderiza o corpo MDX (conteúdo do repo, revisado em PR) no servidor. */
export async function Mdx({ source, components = {} }: { source: string; components?: MdxComponents }) {
  const { default: Content } = await evaluate(source, { ...runtime, development: false, remarkPlugins: [remarkGfm] });
  return (
    <div className="qe-prose">
      <Content components={{ table: ProseTable, ...components }} />
    </div>
  );
}

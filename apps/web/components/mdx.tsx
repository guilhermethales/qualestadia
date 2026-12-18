import { evaluate } from "@mdx-js/mdx";
import * as runtime from "react/jsx-runtime";
import type { ComponentType } from "react";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type MdxComponents = Record<string, ComponentType<any>>;

/** Renderiza o corpo MDX (conteúdo do repo, revisado em PR) no servidor. */
export async function Mdx({ source, components = {} }: { source: string; components?: MdxComponents }) {
  const { default: Content } = await evaluate(source, { ...runtime, development: false });
  return (
    <div className="qe-prose">
      <Content components={components} />
    </div>
  );
}

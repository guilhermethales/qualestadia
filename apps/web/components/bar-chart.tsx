/** Gráfico de barras do MDX (`<Grafico />`), igual para todos os destinos. */

export interface BarChartProps {
  titulo: string;
  /** Uma barra por linha: rótulo, número e, se quiser, o texto que aparece no lugar do número. */
  linhas: [rotulo: string, valor: number, texto?: string][];
  /** Escrita depois de cada número: "mm", "km", "dias". */
  unidade?: string;
  /** Nome da coluna dos rótulos, para leitor de tela e robô. */
  coluna?: string;
  /** Rótulos em destaque. Sem o campo, todas as barras têm a mesma cor. */
  destaque?: string[];
  /** O que o gráfico mostra, em uma frase. */
  nota?: string;
  fonte: string;
  url?: string;
}

const number = new Intl.NumberFormat("pt-BR");

/**
 * É uma tabela com a barra desenhada ao lado do número: quem lê sem estilo, com leitor de tela ou por robô
 * recebe os mesmos valores. Uma série só, começando no zero.
 */
export function BarChart({ titulo, linhas, unidade, coluna = "Item", destaque, nota, fonte, url }: BarChartProps) {
  if (linhas.some(([, v]) => !Number.isFinite(v) || v < 0)) throw new Error(`Gráfico "${titulo}": os valores precisam ser números a partir de zero`);
  const max = Math.max(...linhas.map(([, v]) => v)) || 1;
  const strong = (label: string) => !destaque || destaque.includes(label);
  return (
    <figure className="not-prose my-6 space-y-3 rounded-xl border border-line bg-paper p-4 sm:p-6">
      <table className="w-full border-collapse text-left text-sm">
        <caption className="pb-3 text-left font-semibold">{titulo}</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">{coluna}</th>
            <th scope="col">{unidade ? `Valor, em ${unidade}` : "Valor"}</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map(([label, value, text]) => (
            <tr key={label}>
              <th scope="row" className={`w-2/5 py-1.5 pr-3 align-middle sm:w-1/3 ${destaque?.includes(label) ? "font-semibold" : "font-normal"}`}>{label}</th>
              <td className="py-1.5 align-middle">
                <span className="flex items-center gap-2">
                  {/* A barra ocupa até 60% da célula, para o número caber sempre ao lado. */}
                  <span aria-hidden className={`h-4 shrink-0 rounded-r ${strong(label) ? "bg-accent" : "bg-accent/35"}`} style={{ width: value ? `max(2px, ${((value / max) * 60).toFixed(1)}%)` : 0 }} />
                  <span className="whitespace-nowrap tabular-nums">{text ?? `${number.format(value)}${unidade ? ` ${unidade}` : ""}`}</span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <figcaption className="space-y-1 text-xs text-muted">
        {nota && <p>{nota}</p>}
        <p>Fonte: {url ? <a href={url} className="underline">{fonte}</a> : fonte}.</p>
      </figcaption>
    </figure>
  );
}

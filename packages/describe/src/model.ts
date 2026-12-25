import type { DescriptionGuide } from "@qe/content";
import { createLlmClient, FormatError, missingKeys as missingPassKeys, modelName, type LlmClient, type LlmClientOptions, type ProviderKeys } from "@qe/llm";
import { BLOCKING_ITEMS, QUALITY_WEIGHTS, draftSchema, judgeSchema, judgeSystem, judgeUser, writerSystem, writerUser, type Feedback } from "./prompt";
import type { DescribeInput, Draft, JudgeVerdict, Usage } from "./types";

export { addUsage, FormatError, PROVIDER_KEY_ENV, ProviderError, ProviderStoppedError, zeroUsage, type Provider, type ProviderKeys } from "@qe/llm";

/**
 * Escritor e avaliador da descrição (ADR-0015). A interface deixa os testes usarem um falso; a
 * implementação real chama os modelos pelo `@qe/llm` (OpenRouter ou Maritaca, pelo `provedor` de cada
 * passada).
 */
export interface Describer {
  /** Modelos de cada passada, gravados em `property_description.model`. */
  readonly models: { write: string; judge: string };
  write(input: DescribeInput, feedback?: Feedback): Promise<{ draft: Draft; usage: Usage }>;
  judge(input: DescribeInput, text: string): Promise<JudgeVerdict & { usage: Usage }>;
}

/** Chaves que faltam para a configuração (escrita e avaliação), pelo nome da variável de ambiente. */
export function missingKeys(config: DescriptionGuide["config"], keys: ProviderKeys): string[] {
  return missingPassKeys([config.escrita, config.avaliacao], keys);
}

export interface DescriberOptions extends LlmClientOptions {
  guide: DescriptionGuide;
  /** Cliente já criado; sem ele, um novo com as chaves e as opções acima. */
  llm?: LlmClient;
}

/**
 * Escritor e avaliador pelos provedores da configuração. Falta a chave de um provedor usado: erro já
 * na criação, antes de qualquer chamada.
 */
export function createDescriber(opts: DescriberOptions): Describer {
  const { escrita, avaliacao } = opts.guide.config;
  const missing = missingKeys(opts.guide.config, opts.keys);
  if (missing.length) throw new Error(`description config needs ${missing.join(" and ")}`);
  const llm = opts.llm ?? createLlmClient(opts);
  // Guia e exemplos no prefixo fixo: os modelos com cache leem do cache a partir da segunda chamada.
  const systems = { write: writerSystem(opts.guide, escrita.saida), judge: judgeSystem(opts.guide, avaliacao.saida) };

  return {
    // Fora do OpenRouter, o provedor entra no nome (o id do modelo não diz de quem é).
    models: { write: modelName(escrita), judge: modelName(avaliacao) },
    async write(input, feedback) {
      const { value, usage } = await llm.json({ pass: escrita, system: systems.write, user: writerUser(input, feedback), name: "descricao", schema: draftSchema });
      return { draft: value, usage };
    },
    async judge(input, text) {
      const { value, usage } = await llm.json({ pass: avaliacao, system: systems.judge, user: judgeUser(input, text), name: "conferencia", schema: judgeSchema });
      const answers = value.respostas;
      const missingItems = BLOCKING_ITEMS.filter((n) => !answers.some((a) => a.n === n));
      if (missingItems.length) throw new FormatError(`judge did not answer item(s) ${missingItems.join(", ")}`, usage);
      // Nota fora da escala ou de outro item fica de fora; faltar nota não reprova (as notas só anotam).
      const scores = value.notas.filter((s) => s.n in QUALITY_WEIGHTS && s.nota >= 0 && s.nota <= 4);
      return { answers, scores, improvement: value.melhoria.trim(), usage };
    },
  };
}

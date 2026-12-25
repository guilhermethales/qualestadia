/**
 * Cliente de modelos de linguagem (OpenRouter e Maritaca), comum a todo uso de IA no backend: resposta
 * em JSON conferida por schema zod, fornecedores sem guarda de dados, novas tentativas e custo de cada
 * chamada. A configuração de cada uso fica num YAML com passadas no formato de `modelPassSchema`.
 */
export { addUsage, createLlmClient, FormatError, jsonSchemaOf, ProviderError, ProviderStoppedError, zeroUsage, type JsonRequest, type LlmClient, type LlmClientOptions, type Usage } from "./client";
export { missingKeys, modelName, modelPassSchema, PROVIDER_KEY_ENV, providerKeysFromEnv, type ModelPass, type Provider, type ProviderKeys } from "./config";

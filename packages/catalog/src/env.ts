/**
 * Trava de produção: dados fictícios nunca vão ao ar (ADR-0026, Q32).
 * Conta como produção QE_ENV=production ou um deploy de produção da Vercel, mesmo com QE_ENV ausente.
 */
export function isProductionEnv(env: Record<string, string | undefined> = process.env): boolean {
  return env.QE_ENV === "production" || env.VERCEL_ENV === "production";
}

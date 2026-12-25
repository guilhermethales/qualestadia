/**
 * Fotos do R2 (endereço absoluto, `R2_MEDIA_PUBLIC_URL` + chave) vão direto do `midia.…`, sem o
 * otimizador da Vercel: a cota gratuita dele acabou com as fotos dos cartões e cada foto fora do
 * cache voltava com erro 402. As fotos editoriais locais (`/fotos/…`) continuam otimizadas.
 */
export function skipOptimizer(src: string): boolean {
  return /^https?:\/\//.test(src);
}

import Link from "next/link";

export default function NotFound() {
  return (
    <div className="space-y-4 py-16 text-center">
      <h1 className="font-serif text-3xl font-semibold">Página não encontrada</h1>
      <p className="text-muted">O endereço pode ter mudado.</p>
      <Link href="/" className="underline">Voltar ao início</Link>
    </div>
  );
}

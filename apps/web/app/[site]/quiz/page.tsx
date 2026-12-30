import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { PhotoCredit } from "@/components/guide-home";
import { Quiz, type CardView } from "@/components/quiz/quiz";
import { getBundle, getQuiz, getToursIndex } from "@/lib/data";
import { pageMetadata } from "@/lib/metadata";
import { photoSrc } from "@/lib/photos";
import { requireGuide } from "@/lib/site";

/** Quiz de viagem (ADR-0048). Fora do menu, do sitemap e dos buscadores até a abertura. */
export const ensureStatic = "navigation";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const quiz = await getQuiz(site.destination);
  if (!quiz) return {};
  return pageMetadata(site, { title: quiz.titulo, description: quiz.descricao, path: "/quiz", photo: quiz.foto, indexable: false });
}

export default async function QuizPage() {
  const site = requireGuide(await siteParam());
  const dest = site.destination;
  const [quiz, bundle, tours] = await Promise.all([getQuiz(dest), getBundle(dest), getToursIndex(dest)]);
  if (!quiz) notFound();
  const cards = quiz.cartas.map(({ foto, foto_de, cena, ...c }): CardView => {
    const photo = foto ?? tours.find((t) => t.slug === foto_de)?.foto;
    return { ...c, ...(photo ? { photo: { src: photoSrc(photo.arquivo), alt: photo.alt, credit: `Foto: ${photo.credito}, ${photo.licenca}` } } : {}), ...(cena ? { scene: cena } : {}) };
  });
  return (
    <div className="mx-auto max-w-4xl space-y-3">
      <div className="relative isolate flex min-h-[27rem] sm:min-h-[32rem] flex-col justify-end overflow-hidden rounded-3xl p-6 text-white sm:p-10">
        <Image src={photoSrc(quiz.foto.arquivo)} alt={quiz.foto.alt} fill priority sizes="(min-width: 896px) 896px, 100vw" className="-z-10 object-cover" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-black/90 via-black/55 to-black/5" />
        <div className="max-w-xl space-y-5">
          <h1 className="font-serif text-5xl leading-[1.05] font-semibold text-balance sm:text-6xl">{quiz.chamada}</h1>
          <p className="text-lg text-white/95">{quiz.intro}</p>
          <Quiz city={bundle.config.name} cards={cards} profiles={quiz.perfis} hasStays={bundle.hasStays} />
        </div>
      </div>
      <p className="text-xs text-muted"><PhotoCredit photo={quiz.foto} /></p>
    </div>
  );
}

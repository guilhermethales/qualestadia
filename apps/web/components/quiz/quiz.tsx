"use client";

import { ArrowRight, Check, ChevronLeft, Heart, LoaderCircle, Luggage, Undo2, User, Users, X, Baby } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState, useTransition, type PointerEvent, type ReactNode } from "react";
import type { Quiz as QuizFile, QuizCard, QuizCompany, QuizPhase, QuizScene, Weekday } from "@qe/content";
import { COMPANY_LABEL, encodeTrip, isEmail, isPhone, likesOf, maskPhone, MAX_DAYS, nextCard, travelerProfile, WEEK, WEEKDAY_LABEL, type QuizAnswers, type QuizSetup } from "@/lib/quiz";
import { capture } from "../analytics";
import { Scene } from "./scenes";

/** Carta pronta para a tela: a foto já resolvida no servidor. */
export type CardView = Pick<QuizCard, "id" | "fase" | "pergunta" | "apoio" | "reacao" | "quando"> & {
  photo?: { src: string; alt: string; credit: string };
  scene?: QuizScene;
};

interface Props {
  city: string;
  cards: CardView[];
  profiles: QuizFile["perfis"];
  hasStays: boolean;
}

type Step = "quem" | "dias" | "chegada" | "cartas" | "montando" | "contato";

const PHASES: { key: QuizPhase; label: string }[] = [
  { key: "jeito", label: "Seu jeito" },
  { key: "passeios", label: "Passeios" },
  { key: "dormir", label: "Onde dormir" },
];
const COMPANY_ICON: Record<QuizCompany, typeof User> = { sozinho: User, casal: Heart, familia: Baby, amigos: Users };
const BUILD_MS = 2200;
const REACTION_MS = 2600;
/** Quanto a carta precisa andar (px), ou com que velocidade (px/ms), para valer como resposta. */
const SWIPE_PX = 90;
const SWIPE_SPEED = 0.55;
const FLY_MS = 240;

/** Botão de começar e, por cima da página, o quiz em tela cheia. */
export function Quiz(props: Props) {
  const [open, setOpen] = useState(false);
  const starter = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    starter.current?.focus();
  }, []);
  return (
    <>
      <button
        ref={starter}
        type="button"
        onClick={() => {
          capture("quiz_started", {});
          setOpen(true);
        }}
        className="flex w-full items-center justify-center gap-2 rounded-full bg-brand px-8 py-4 text-lg font-semibold text-white shadow-lg transition active:scale-[0.98] sm:w-auto"
      >
        Começar <ArrowRight aria-hidden className="size-5" />
      </button>
      {/* Direto no body: dentro da capa, o aviso de cookies ficaria por cima. */}
      {open && createPortal(<Game {...props} onClose={close} />, document.body)}
    </>
  );
}

function Game({ city, cards, profiles, hasStays, onClose }: Props & { onClose: () => void }) {
  const [step, setStep] = useState<Step>("quem");
  const [quem, setQuem] = useState<QuizCompany>();
  const [dias, setDias] = useState<number>();
  const [chegada, setChegada] = useState<Weekday>();
  const [answers, setAnswers] = useState<QuizAnswers>({});
  /** Ordem das respostas, para desfazer. */
  const [history, setHistory] = useState<string[]>([]);
  const [reaction, setReaction] = useState<string>();
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);

  const setup: QuizSetup = { quem: quem ?? "casal", dias: dias ?? 2, ...(chegada ? { chegada } : {}) };
  const card = step === "cartas" ? nextCard(cards, setup, answers) : undefined;
  const liked = likesOf(answers);
  const code = encodeTrip(setup, answers, cards);

  // A página de trás não rola, e o foco entra no quiz.
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    root.current?.focus();
    return () => {
      document.body.style.overflow = before;
    };
  }, []);

  useEffect(() => {
    if (!reaction) return;
    const t = setTimeout(() => setReaction(undefined), REACTION_MS);
    return () => clearTimeout(t);
  }, [reaction]);

  useEffect(() => {
    if (step !== "montando") return;
    router.prefetch(`/quiz/${code}`);
    const t = setTimeout(() => setStep("contato"), BUILD_MS);
    return () => clearTimeout(t);
  }, [step, code, router]);

  function answer(id: string, yes: boolean) {
    const next = { ...answers, [id]: yes };
    setAnswers(next);
    setHistory([...history, id]);
    setReaction(yes ? cards.find((c) => c.id === id)?.reacao : undefined);
    if (yes) navigator.vibrate?.(12);
    if (nextCard(cards, setup, next)) return;
    capture("quiz_finished", { answered: history.length + 1, liked: likesOf(next).size, days: setup.dias, company: setup.quem });
    setReaction(undefined);
    setStep("montando");
  }

  function back() {
    setReaction(undefined);
    const last = history.at(-1);
    if (step === "cartas" && last) {
      setAnswers(Object.fromEntries(Object.entries(answers).filter(([id]) => id !== last)));
      setHistory(history.slice(0, -1));
    } else if (step === "contato") {
      // Volta à última carta, que é a última resposta dada.
      setAnswers(Object.fromEntries(Object.entries(answers).filter(([id]) => id !== last)));
      setHistory(history.slice(0, -1));
      setStep("cartas");
    } else if (step === "cartas") setStep("chegada");
    else if (step === "chegada") setStep("dias");
    else if (step === "dias") setStep("quem");
  }

  const inSetup = step === "quem" || step === "dias" || step === "chegada";
  return (
    <div
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={`Monte seu roteiro em ${city}`}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
        if (e.key === "Tab") keepFocus(e, root.current);
      }}
      className="fixed inset-0 z-50 flex justify-center bg-surface text-ink outline-none"
    >
      <div className="relative flex h-dvh w-full max-w-md flex-col px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-3">
          {step === "quem" || step === "montando" ? (
            <span className="size-10" />
          ) : (
            <IconButton label="Voltar" onClick={back}><ChevronLeft aria-hidden className="size-6" /></IconButton>
          )}
          <Progress cards={cards} card={card} step={step} setupDone={[quem, dias, chegada].filter(Boolean).length} />
          <IconButton label="Sair do quiz" onClick={onClose}><X aria-hidden className="size-5" /></IconButton>
        </div>

        {inSetup && (
          <div key={step} className="flex min-h-0 flex-1 animate-[quiz-in_.35s_ease-out] flex-col justify-center gap-7 overflow-y-auto py-6 motion-reduce:animate-none">
            {step === "quem" && (
              <Choice title="Quem vai nessa viagem?">
                <div className="grid grid-cols-2 gap-3">
                  {(Object.keys(COMPANY_LABEL) as QuizCompany[]).map((q) => {
                    const Icon = COMPANY_ICON[q];
                    return (
                      <Tile key={q} on={quem === q} onClick={() => { setQuem(q); setStep("dias"); }} className="aspect-square flex-col text-xl">
                        <Icon aria-hidden className="size-10 text-brand" strokeWidth={1.6} />
                        {COMPANY_LABEL[q]}
                      </Tile>
                    );
                  })}
                </div>
              </Choice>
            )}
            {step === "dias" && (
              <Choice title={`Quantos dias em ${city}?`} hint="Conte só os dias inteiros por lá.">
                <div className="grid gap-3">
                  {Array.from({ length: MAX_DAYS }, (_, i) => i + 1).map((n) => (
                    <Tile key={n} on={dias === n} onClick={() => { setDias(n); setStep("chegada"); }} className="justify-between px-6 py-4 text-lg">
                      <span>{n === 1 ? "1 dia" : n === MAX_DAYS ? `${n} dias ou mais` : `${n} dias`}</span>
                      <span aria-hidden className="flex gap-1.5">{Array.from({ length: n }, (_, k) => <span key={k} className="size-3 rounded-full bg-brand" />)}</span>
                    </Tile>
                  ))}
                </div>
              </Choice>
            )}
            {step === "chegada" && (
              <Choice title={dias === 1 ? "Em que dia você vai?" : "Em que dia você chega?"} hint="Trem, igrejas e museus têm dia certo para abrir.">
                <div className="grid grid-cols-2 gap-3">
                  {[...WEEK, undefined].map((d) => (
                    <Tile key={d ?? "qualquer"} on={d !== undefined && chegada === d} onClick={() => { setChegada(d); setStep("cartas"); }} className="py-4.5 text-lg">
                      {d ? WEEKDAY_LABEL[d] : "Ainda não sei"}
                    </Tile>
                  ))}
                </div>
              </Choice>
            )}
          </div>
        )}

        {card && (
          <Deck
            key={card.id}
            card={card}
            following={(yes) => nextCard(cards, setup, { ...answers, [card.id]: yes })}
            first={history.length === 0}
            onAnswer={(yes) => answer(card.id, yes)}
            onUndo={history.length > 0 ? back : undefined}
            bag={liked.size}
          />
        )}
        <p aria-live="polite" className="pointer-events-none absolute inset-x-6 top-20 z-20 flex justify-center">
          {reaction && <span key={reaction} className="animate-[quiz-in_.3s_ease-out] rounded-full bg-ink px-4 py-2.5 text-center text-sm font-medium text-white shadow-lg motion-reduce:animate-none">{reaction}</span>}
        </p>

        {step === "montando" && <Building items={cards.filter((c) => liked.has(c.id))} city={city} />}
        {step === "contato" && <Gate code={code} setup={setup} city={city} profile={travelerProfile(profiles, liked)} liked={liked.size} hasStays={hasStays} />}
      </div>
    </div>
  );
}

/** O Tab dá a volta dentro do quiz. */
function keepFocus(e: React.KeyboardEvent, root: HTMLElement | null) {
  const items = root?.querySelectorAll<HTMLElement>("button:not(:disabled), input, a[href]");
  if (!items?.length) return;
  const [first, last] = [items[0]!, items[items.length - 1]!];
  if (e.shiftKey && (document.activeElement === first || document.activeElement === root)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="grid size-10 shrink-0 place-items-center rounded-full text-ink hover:bg-accent-soft">
      {children}
    </button>
  );
}

/** Três barras, uma por fase; as perguntas do começo contam na primeira. */
function Progress({ cards, card, step, setupDone }: { cards: CardView[]; card?: CardView; step: Step; setupDone: number }) {
  const at = card ? PHASES.findIndex((p) => p.key === card.fase) : step === "montando" || step === "contato" ? PHASES.length : 0;
  const inPhase = (key: QuizPhase) => cards.filter((c) => c.fase === key);
  const share = (i: number) => {
    if (i !== at) return i < at ? 1 : 0;
    const list = inPhase(PHASES[i]!.key);
    const extra = i === 0 ? 3 : 0;
    const done = (card ? list.indexOf(card) : 0) + (i === 0 ? (card ? 3 : setupDone) : 0);
    return done / (list.length + extra);
  };
  return (
    <div className="flex-1">
      <div className="flex gap-1.5" aria-hidden>
        {PHASES.map((p, i) => (
          <span key={p.key} className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
            <span className="block h-full rounded-full bg-brand transition-[width] duration-300" style={{ width: `${share(i) * 100}%` }} />
          </span>
        ))}
      </div>
      <p className="mt-1.5 text-center text-xs font-medium text-muted">{PHASES[at]?.label ?? "Pronto"}</p>
    </div>
  );
}

function Choice({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <>
      <div className="space-y-2 text-center">
        <h2 className="font-serif text-4xl leading-tight font-semibold">{title}</h2>
        {hint && <p className="text-muted">{hint}</p>}
      </div>
      {children}
    </>
  );
}

function Tile({ on, onClick, className, children }: { on: boolean; onClick: () => void; className: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`flex items-center justify-center gap-3 rounded-2xl border-2 bg-paper font-semibold shadow-sm transition active:scale-[0.97] ${on ? "border-brand" : "border-transparent hover:border-line"} ${className}`}
    >
      {children}
    </button>
  );
}

/* ------------------------------- cartas ------------------------------- */

function CardArt({ card, eager }: { card: CardView; eager?: boolean }) {
  return card.photo ? (
    <Image src={card.photo.src} unoptimized alt={card.photo.alt} fill sizes="(min-width: 448px) 416px, 100vw" loading={eager ? "eager" : "lazy"} draggable={false} className="object-cover" />
  ) : (
    card.scene && <Scene name={card.scene} className="absolute inset-0 size-full" />
  );
}

function CardFace({ card, eager }: { card: CardView; eager?: boolean }) {
  return (
    <>
      <CardArt card={card} eager={eager} />
      <div className="absolute inset-x-0 bottom-0 space-y-2 bg-linear-to-t from-black/90 via-black/65 to-transparent px-6 pt-24 pb-6 text-white">
        <h2 className="font-serif text-[2rem] leading-[1.1] font-semibold text-balance">{card.pergunta}</h2>
        {card.apoio && <p className="text-base leading-snug text-white/90">{card.apoio}</p>}
        {card.photo && <p className="text-[0.6875rem] text-white/65">{card.photo.credit}</p>}
      </div>
    </>
  );
}

function Deck({ card, following, first, onAnswer, onUndo, bag }: {
  card: CardView;
  following: (yes: boolean) => CardView | undefined;
  first: boolean;
  onAnswer: (yes: boolean) => void;
  onUndo?: () => void;
  bag: number;
}) {
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [leaving, setLeaving] = useState<boolean>();
  const start = useRef<{ x: number; t: number }>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const leave = useCallback((yes: boolean) => {
    if (timer.current) return;
    setLeaving(yes);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    timer.current = setTimeout(() => onAnswer(yes), still ? 0 : FLY_MS);
  }, [onAnswer]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") leave(true);
      if (e.key === "ArrowLeft") leave(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leave]);

  function down(e: PointerEvent<HTMLDivElement>) {
    if (leaving !== undefined || !e.isPrimary) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, t: e.timeStamp };
    setDragging(true);
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    if (!start.current) return;
    const moved = e.clientX - start.current.x;
    const speed = Math.abs(moved) / Math.max(1, e.timeStamp - start.current.t);
    start.current = null;
    setDragging(false);
    if (Math.abs(moved) > SWIPE_PX || (Math.abs(moved) > 30 && speed > SWIPE_SPEED)) leave(moved > 0);
    else setDx(0);
  }

  const lean = leaving === undefined ? dx : leaving ? 1 : -1;
  const next = following(lean >= 0);
  // A outra possível próxima carta já vai carregando a foto.
  const other = following(lean < 0);
  const x = leaving === undefined ? `${dx}px` : leaving ? "130%" : "-130%";
  const tilt = leaving === undefined ? dx / 18 : leaving ? 18 : -18;
  const stamp = leaving === undefined ? Math.min(1, Math.abs(dx) / SWIPE_PX) : 1;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 pt-3">
      <div className="relative min-h-0 flex-1">
        {next && (
          <div aria-hidden className="absolute inset-0 scale-[0.95] overflow-hidden rounded-3xl bg-accent-soft opacity-80" >
            <CardFace card={next} eager />
          </div>
        )}
        {other?.photo && other.id !== next?.id && <div aria-hidden className="absolute size-px overflow-hidden opacity-0"><CardArt card={other} eager /></div>}
        <div
          data-card={card.id}
          onPointerDown={down}
          onPointerMove={(e) => start.current && setDx(e.clientX - start.current.x)}
          onPointerUp={up}
          onPointerCancel={() => {
            start.current = null;
            setDragging(false);
            setDx(0);
          }}
          className={`absolute inset-0 cursor-grab touch-none overflow-hidden rounded-3xl bg-accent-soft shadow-xl select-none active:cursor-grabbing ${dragging ? "" : "transition-transform duration-250 ease-out motion-reduce:transition-none"}`}
          style={{ transform: `translateX(${x}) rotate(${tilt}deg)` }}
        >
          <CardFace card={card} eager />
          {(dx !== 0 || leaving !== undefined) && (
            <span
              aria-hidden
              style={{ opacity: stamp }}
              className={`absolute top-8 rounded-xl border-4 px-4 py-1 text-3xl font-bold tracking-wide uppercase ${lean >= 0 ? "left-6 -rotate-12 border-emerald-500 bg-white/90 text-emerald-700" : "right-6 rotate-12 border-rose-600 bg-white/90 text-rose-700"}`}
            >
              {lean >= 0 ? "Sim" : "Não"}
            </span>
          )}
          {first && dx === 0 && leaving === undefined && (
            <span aria-hidden className="absolute top-6 left-1/2 w-max -translate-x-1/2 rounded-full bg-white/95 px-4 py-2 text-sm font-semibold text-ink shadow">
              ← Não · arraste a carta · Sim →
            </span>
          )}
        </div>
      </div>
      <div className="grid grid-cols-[3.5rem_1fr_3.5rem] items-center">
        {onUndo ? (
          <button type="button" aria-label="Desfazer a última resposta" onClick={onUndo} className="grid size-12 place-items-center rounded-full border border-line bg-paper text-muted active:scale-95">
            <Undo2 aria-hidden className="size-5" />
          </button>
        ) : <span />}
        <div className="flex justify-center gap-7">
          <button type="button" aria-label={`Não: ${card.pergunta}`} onClick={() => leave(false)} className="grid size-18 place-items-center rounded-full border border-line bg-paper text-rose-600 shadow-md transition active:scale-90">
            <X aria-hidden className="size-9" strokeWidth={2.5} />
          </button>
          <button type="button" aria-label={`Sim: ${card.pergunta}`} onClick={() => leave(true)} className="grid size-18 place-items-center rounded-full bg-emerald-600 text-white shadow-md transition active:scale-90">
            <Heart aria-hidden className="size-9 fill-current" />
          </button>
        </div>
        <p className="relative grid size-12 place-items-center justify-self-end text-ink">
          <Luggage aria-hidden className="size-8" strokeWidth={1.6} />
          <span key={bag} className="absolute -top-0.5 -right-0.5 grid size-5.5 animate-[quiz-pop_.35s_ease-out] place-items-center rounded-full bg-brand text-xs font-bold text-white motion-reduce:animate-none">{bag}</span>
          <span className="sr-only">{bag === 1 ? "item na mala" : "itens na mala"}</span>
        </p>
      </div>
    </div>
  );
}

/* ------------------------------- fim ------------------------------- */

function Building({ items, city }: { items: CardView[]; city: string }) {
  const shown = items.slice(0, 6);
  return (
    <div role="status" className="flex flex-1 flex-col items-center justify-center gap-8 text-center">
      <div className="relative h-52 w-full">
        {shown.map((c, i) => (
          <div
            key={c.id}
            className="absolute top-3 left-1/2 h-44 w-32 animate-[quiz-deal_.45s_ease-out_both] overflow-hidden rounded-2xl border-4 border-white bg-accent-soft shadow-lg motion-reduce:animate-none"
            style={{ marginLeft: `${-64 + (i - (shown.length - 1) / 2) * 38}px`, rotate: `${(i - (shown.length - 1) / 2) * 7}deg`, animationDelay: `${i * 220}ms` }}
          >
            <CardArt card={c} eager />
          </div>
        ))}
      </div>
      <div className="space-y-2">
        <h2 className="font-serif text-3xl font-semibold">Montando sua viagem</h2>
        <p className="text-muted">Encaixando tudo nos dias em que {city} abre.</p>
      </div>
    </div>
  );
}

function Gate({ code, setup, city, profile, liked, hasStays }: { code: string; setup: QuizSetup; city: string; profile: QuizFile["perfis"][number]; liked: number; hasStays: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [tried, setTried] = useState(false);
  const errors = { email: !isEmail(email), phone: !isPhone(phone) };

  // O contato ainda não vai a lugar nenhum (ADR-0048): serve só para liberar o roteiro nesta tela.
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setTried(true);
    if (errors.email || errors.phone) {
      e.currentTarget.querySelector<HTMLInputElement>(errors.email ? "#quiz-email" : "#quiz-phone")?.focus();
      return;
    }
    capture("quiz_unlocked", { liked, days: setup.dias, company: setup.quem });
    startTransition(() => router.push(`/quiz/${code}`));
  }

  const field = "w-full rounded-xl border bg-paper px-4 py-3.5 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30";
  return (
    <div className="min-h-0 flex-1 animate-[quiz-in_.4s_ease-out] overflow-y-auto pt-3 pb-4 motion-reduce:animate-none">
      <div className="space-y-4">
        <div className="space-y-1.5 rounded-3xl bg-brand px-5 py-5 text-center text-white">
          <p className="text-sm font-medium text-white/90">Seu perfil de viagem</p>
          <h2 className="font-serif text-3xl leading-tight font-semibold">{profile.nome}</h2>
          <p className="text-white/95">{profile.frase}</p>
        </div>
        <div className="relative overflow-hidden rounded-2xl border border-line bg-paper p-4">
          <div aria-hidden className="space-y-3 blur-[5px]">
            {[70, 52].map((w) => (
              <div key={w} className="flex items-center gap-3">
                <span className="size-12 shrink-0 rounded-lg bg-accent/40" />
                <span className="flex-1 space-y-2"><span className="block h-3 rounded bg-ink/50" style={{ width: `${w}%` }} /><span className="block h-2.5 w-4/5 rounded bg-ink/25" /></span>
              </div>
            ))}
          </div>
          <p className="absolute inset-0 grid place-items-center bg-paper/45 px-4 text-center text-lg font-semibold">
            {setup.dias === 1 ? "Seu dia" : `Seus ${setup.dias} dias`} em {city}{hasStays ? " + 3 hospedagens" : ""}
          </p>
        </div>
        <form noValidate onSubmit={submit} className="space-y-3">
          <h3 className="text-center text-xl font-semibold">Falta só isto para liberar</h3>
          <div className="space-y-1.5">
            <label htmlFor="quiz-email" className="text-sm font-medium">E-mail</label>
            <input id="quiz-email" type="email" inputMode="email" autoComplete="email" placeholder="voce@exemplo.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={tried && errors.email} aria-describedby="quiz-email-erro" className={`${field} ${tried && errors.email ? "border-rose-600" : "border-line"}`} />
            <p id="quiz-email-erro" className="text-sm text-rose-700 empty:hidden">{tried && errors.email ? "Confira o e-mail: falta alguma parte." : ""}</p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="quiz-phone" className="text-sm font-medium">WhatsApp</label>
            <input id="quiz-phone" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="(11) 91234-5678" value={phone} onChange={(e) => setPhone(maskPhone(e.target.value))} aria-invalid={tried && errors.phone} aria-describedby="quiz-phone-erro" className={`${field} ${tried && errors.phone ? "border-rose-600" : "border-line"}`} />
            <p id="quiz-phone-erro" className="text-sm text-rose-700 empty:hidden">{tried && errors.phone ? "Digite o celular com DDD." : ""}</p>
          </div>
          <button type="submit" disabled={pending} className="flex w-full items-center justify-center gap-2 rounded-full bg-brand px-6 py-4 text-lg font-semibold text-white transition active:scale-[0.98] disabled:opacity-80">
            {pending ? <><LoaderCircle aria-hidden className="size-5 animate-spin" /> Abrindo</> : <>Ver meu roteiro <Check aria-hidden className="size-5" /></>}
          </button>
          <p className="text-center text-sm text-muted">Grátis. Você abre o roteiro na hora.</p>
        </form>
      </div>
    </div>
  );
}

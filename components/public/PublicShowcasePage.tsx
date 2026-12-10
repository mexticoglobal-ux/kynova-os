"use client";

import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  FileText,
  Mail,
  Sparkles,
  Store,
  type LucideIcon,
} from "lucide-react";
import { useI18n } from "@/components/i18n/I18nProvider";
import { BackButton } from "@/components/ui/BackButton";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/Button";
import type { Messages } from "@/lib/i18n/messages";
import { es } from "@/lib/i18n/messages/es";

type PublicPageKey = keyof NonNullable<Messages["publicPages"]>;

const ICONS: Record<PublicPageKey, LucideIcon> = {
  docs: FileText,
  academy: BookOpen,
  marketplace: Store,
  contact: Mail,
};

export function PublicShowcasePage({ page }: { page: PublicPageKey }) {
  const { m } = useI18n();
  const copy = (m.publicPages ?? es.publicPages)[page];
  const Icon = ICONS[page];

  return (
    <div className="mx-auto max-w-6xl px-4 pb-24 pt-8 sm:px-6">
      <BackButton />

      <header className="card relative mt-8 overflow-hidden p-7 sm:p-12">
        <div aria-hidden className="glow absolute inset-0" />
        <div className="relative max-w-3xl">
          <Badge tone="accent" className="gap-2">
            <Icon aria-hidden className="h-3.5 w-3.5" />
            {copy.eyebrow}
          </Badge>
          <h1 className="mt-5 text-4xl font-semibold tracking-tight sm:text-5xl">{copy.title}</h1>
          <p className="mt-4 max-w-2xl text-lg text-ink-muted">{copy.subtitle}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/dashboard" className={buttonClass("primary", "md")}>
              {m.common.startFree}
              <ArrowRight aria-hidden className="ml-2 inline h-4 w-4" />
            </Link>
            <Link href="/pricing" className={buttonClass("secondary", "md")}>
              {m.common.viewPricing}
            </Link>
          </div>
        </div>
      </header>

      <section className="mt-12" aria-labelledby={`${page}-highlights`}>
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-primary">{m.common.illustrative}</p>
            <h2
              id={`${page}-highlights`}
              className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl"
            >
              {copy.sectionTitle}
            </h2>
          </div>
          <span className="inline-flex items-center gap-2 rounded-full border border-line-soft bg-raised px-3 py-1.5 text-xs text-ink-muted">
            <Sparkles aria-hidden className="h-3.5 w-3.5 text-primary" />
            {copy.demoLabel}
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {copy.cards.map((card) => (
            <article key={card.title} className="card p-6">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/15 text-primary">
                <Icon aria-hidden className="h-5 w-5" />
              </span>
              <h3 className="mt-5 text-lg font-semibold">{card.title}</h3>
              <p className="mt-2 text-sm leading-6 text-ink-muted">{card.body}</p>
            </article>
          ))}
        </div>
      </section>

      <aside className="mt-10 rounded-card border border-line-soft bg-raised/70 p-6 sm:p-8">
        <h2 className="text-xl font-semibold">{copy.noteTitle}</h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-ink-muted">{copy.noteBody}</p>
        {page === "contact" && (
          <a
            className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 py-2 text-sm font-medium text-ink transition hover:bg-raised-strong"
            href="mailto:novamarketingstudiocr@gmail.com"
          >
            <Mail aria-hidden className="h-4 w-4" />
            novamarketingstudiocr@gmail.com
          </a>
        )}
      </aside>
    </div>
  );
}

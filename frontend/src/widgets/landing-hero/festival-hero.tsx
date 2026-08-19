"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { fetchLandingFestival, festivalInfo } from "@/entities/festival";
import { usePrivacyConsentGate } from "@/features/privacy/model/use-privacy-consent-gate";
import { PrivacyConsentChecklist } from "@/features/privacy/ui/privacy-consent-checklist";

// 공개 축제 조회에 실패하면 기본 안내를 표시한다.
export function FestivalHero() {
  const { data = festivalInfo } = useQuery({
    queryKey: ["landing-festival"],
    queryFn: fetchLandingFestival,
    staleTime: 5 * 60_000,
  });
  const gate = usePrivacyConsentGate();

  return (
    <div className="flex w-full flex-col items-center">
      <section className="bg-brand-gradient-ink w-full mt-12 rounded-2xl p-8 text-primary-foreground sm:p-10 lg:mt-16 lg:w-fit">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-primary-foreground/70">
              {data.period.start} ~ {data.period.end}
            </p>
            <h2 className="mt-2 text-2xl font-semibold">{data.name}</h2>
            <p className="mt-2 max-w-lg text-sm leading-relaxed text-primary-foreground/80 whitespace-normal break-words">
              {data.description}
            </p>
          </div>
          <button
            type="button"
            disabled={!gate.canEnter || gate.isPending}
            onClick={gate.handleEnter}
            className="group inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-background px-6 py-3 text-sm font-medium text-primary transition-transform hover:bg-background active:scale-95 disabled:pointer-events-none disabled:opacity-50"
          >
            방문객으로 둘러보기
            <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
          </button>
        </div>
      </section>
      <PrivacyConsentChecklist gate={gate} />
    </div>
  );
}

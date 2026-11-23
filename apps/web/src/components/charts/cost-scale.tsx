"use client";

import { useT } from "@/i18n/provider";
import { COST_LEVELS } from "@/lib/training-cost";
import { COST_FILL } from "./legend";

/** The 0–10 scale with its five levels, always above a cost chart. */
export function CostScale({ coloured }: { coloured: boolean }) {
  const t = useT();
  return (
    <div className="flex flex-wrap gap-[3px]">
      {COST_LEVELS.map((name, i) => (
        <span
          key={name}
          className="flex-[1_1_90px] rounded-lg px-2.5 py-1 text-xs leading-tight"
          style={{ background: coloured ? COST_FILL[i] : "var(--panel-2)", color: coloured && i > 2 ? "#fff" : "var(--mist)" }}
        >
          <b className="block text-base font-semibold">{t("{a} a {b}", { a: i * 2, b: i * 2 + 2 })}</b>
          {t(name)}
        </span>
      ))}
    </div>
  );
}

export function CostNote() {
  const t = useT();
  return (
    <p className="text-xs text-mute">
      {t(
        "Custo de 0 a 10. Cada ponto vale 500 m nadados ao ritmo de limiar do próprio atleta, por isso o mesmo número pesa o mesmo para todos. Mais depressa ou com menos descanso conta mais. Nadar abaixo do seu normal não baixa o custo: o corpo não responde, mas o esforço é o mesmo ou maior, e isso soma esforço extra (a laranja). Usa os tempos das séries principais, o plano escrito para o resto e um pouco o ginásio. Provas não contam.",
      )}
    </p>
  );
}

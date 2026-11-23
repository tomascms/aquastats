"use client";

import type { MessageKey } from "@/i18n";
import { useT } from "@/i18n/provider";
import type { RepState, Who } from "@/lib/explained-times";

/** Three states, three colours, nothing else coloured: green faster, grey normal, orange slower than usual. */
export const STATE_CHIP: Record<RepState, string> = {
  faster: "bg-good-soft text-good",
  normal: "bg-panel-2 text-mist",
  slower: "bg-slower-soft text-slower",
};
export const STATE_DOT: Record<RepState, string> = { faster: "bg-good", normal: "bg-line-strong", slower: "bg-slower" };
const NORMAL_FOR: Record<Who, MessageKey> = { F: "normal para ela", M: "normal para ele", "": "normal para o atleta" };

export function StateLegend({ who }: { who: Who }) {
  const t = useT();
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-mute">
      {(
        [
          ["faster", t("mais rápido do que costuma")],
          ["normal", t(NORMAL_FOR[who] ?? NORMAL_FOR[""])],
          ["slower", t("mais lento do que costuma")],
        ] as const
      ).map(([state, label]) => (
        <span key={state} className="inline-flex items-center gap-1.5">
          <span aria-hidden className={`inline-block h-2.5 w-2.5 rounded-full ${STATE_DOT[state]}`} />
          {label}
        </span>
      ))}
    </p>
  );
}

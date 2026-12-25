import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import type { PlanWarning as Warning } from "@catervas/core";

/**
 * The risk of what comes under it: something that can cost the person their Claude or ChatGPT account. It never stops
 * the person. `children` holds the safer way, as a button, where there is one.
 */
export function PlanWarning({ warning, className = "", children }: { warning: Warning; className?: string; children?: ReactNode }) {
  return (
    <div role="note" className={`flex items-start gap-2 rounded-lg border border-wait bg-wait-soft px-3 py-2 text-left text-[12px] text-wait-ink ${className}`}>
      <TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{warning.title}</p>
        <p className="text-pretty">{warning.text}</p>
        {children}
      </div>
    </div>
  );
}

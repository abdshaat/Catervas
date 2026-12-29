import { useEffect, useRef, useState } from "react";
import type { WorkspaceSpending } from "@catervas/daemon";
import { FloatingMenu, anchorBelow } from "./Menu";
import { store, useCatervas } from "./store";

/** An amount in dollars as a person reads it on an invoice, such as "$4.12", or "under $0.01". */
export function dollars(usd: number): string {
  if (usd > 0 && usd < 0.01) return "under $0.01";
  return `$${usd.toFixed(2)}`;
}

/** A month "2026-12" as "December 2026". */
export function monthName(month: string): string {
  const [year, number] = month.split("-").map(Number);
  return new Date(year!, number! - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

/**
 * The words beside the workspace's name, or null while its agents used no model yet. The agent programs work the
 * amount out from the makers' prices, so it is an estimate: with a subscription nobody pays it.
 */
export function spendingWords(spending: WorkspaceSpending): string | null {
  if (spending.months.every((each) => each.usd === 0)) return null;
  return `${dollars(spending.months.find((each) => each.month === spending.month)?.usd ?? 0)} model use this month (estimate)`;
}

/**
 * What the workspace's agents spent on model use this month, beside the workspace's name. A
 * press opens each agent's part and the months before, so that a freelancer can put the sum on the client's invoice.
 * Catervas only shows the amount: each person pays the model's maker directly.
 */
export function MonthSpending({ groupId }: { groupId: string }) {
  const changes = useCatervas().spendingChanges[groupId] ?? 0;
  const [spending, setSpending] = useState<WorkspaceSpending | null>(null);
  const [open, setOpen] = useState<{ top: number; left: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let current = true;
    void store.loadMonthSpending(groupId).then((read) => {
      if (current && read) setSpending(read);
    });
    return () => {
      current = false;
    };
  }, [groupId, changes]);
  const words = spending && spendingWords(spending);
  if (!spending || !words) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="underline decoration-dotted underline-offset-2 hover:text-ink-2"
        title="An estimate from the agent programs, at the model makers' prices"
        onClick={() => setOpen(open ? null : anchorBelow(button.current, 288))}
      >
        {words}
      </button>
      {open && (
        <FloatingMenu at={open} width={288} opener={button} onClose={() => setOpen(null)} label="Model use by month">
          <div className="px-3 py-2 text-[12.5px]">
            {spending.months.map((month) => (
              <div key={month.month} className="py-1.5">
                <p className="flex justify-between font-medium">
                  <span>{monthName(month.month)}</span>
                  <span>{dollars(month.usd)}</span>
                </p>
                {month.agents.map((agent) => (
                  <p key={agent.id} className="flex justify-between text-ink-2">
                    <span className="truncate">{agent.name}</span>
                    <span>{dollars(agent.usd)}</span>
                  </p>
                ))}
              </div>
            ))}
            <p className="mt-1 border-t border-line pt-2 text-[11.5px] text-ink-3">
              An estimate at the model makers' prices. With a subscription, you pay the subscription and not this amount. Catervas charges nothing for model use.
            </p>
          </div>
        </FloatingMenu>
      )}
    </>
  );
}

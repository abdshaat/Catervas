import { Settings } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AutomaticMessage } from "@catervas/core";
import type { GroupView } from "@catervas/daemon";
import { anchorBelow, useDismiss } from "./Menu";
import { store, useCatervas } from "./store";
import { LogoMark, Switch } from "./ui";

const label = "manage Catervas automatic messaging system";
const width = 308;

export function AutomaticSwitches({ group, first }: { group: GroupView; first?: AutomaticMessage }) {
  const reset = { key: "resumeAfterReset", name: "Continue after reset" } as const;
  const open = { key: "continueOpenRequests", name: "Continue open requests" } as const;
  const choices = first === "openRequests" ? [open, reset] : [reset, open];
  return (
    <div role="group" aria-label="Automatic messages" className="px-3 py-1.5 text-[13px] text-ink">
      <p className="break-words py-1 text-[12px] text-ink-3">All threads in {group.name}</p>
      {choices.map(({ key, name }) => {
        const on = group[key] !== false;
        return (
          <div key={key} className="flex min-h-11 items-center gap-2 border-b border-line last:border-0">
            <span className="flex-1 font-medium">{name}</span>
            <span aria-hidden className="text-ink-3">{on ? "On" : "Off"}</span>
            <Switch label={name} on={on} onChange={(value) => void store.setAutomaticMessage(group.id, key, value)} />
          </div>
        );
      })}
    </div>
  );
}

export function AutomaticNotice({ reason, groupId }: { reason: AutomaticMessage; groupId?: string | undefined }) {
  const group = useCatervas().groups.find((each) => each.id === groupId);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useDismiss(open, (restore) => {
    setOpen(false);
    if (restore) button.current?.focus();
  }, [panel, button]);
  useLayoutEffect(() => {
    const node = panel.current;
    if (!open || !node || !button.current) return;
    const { left, top } = anchorBelow(button.current, width);
    const above = button.current.getBoundingClientRect().top - node.offsetHeight - 4;
    node.style.left = left + "px";
    node.style.top = (top + node.offsetHeight > window.innerHeight - 8 ? Math.max(8, above) : top) + "px";
    node.querySelector("button")?.focus({ preventScroll: true });
  }, [open]);

  return (
    <div className="border-y border-line py-2 text-sm">
      <div className="flex items-center gap-2 font-semibold">
        <LogoMark size={18} />
        Catervas
        {group && (
          <span className="group/gear relative">
            <button type="button" ref={button} aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}
              className="grid size-8 place-items-center rounded-md text-ink-3 hover:bg-hover hover:text-ink pointer-coarse:size-11">
              <Settings size={16} aria-hidden />
            </button>
            {!open && (
              <span role="tooltip" className="pointer-events-none invisible absolute -left-24 bottom-full z-30 mb-1 w-max max-w-[min(20rem,65vw)] rounded-md bg-primary px-2 py-1 text-xs font-normal text-primary-ink group-hover/gear:visible group-focus-within/gear:visible">
                {label}
              </span>
            )}
            {open && createPortal(
              <div ref={panel} className="pop fixed z-50 max-h-[calc(100vh-16px)] max-w-[calc(100vw-16px)] overflow-y-auto font-normal"
                style={{ width }} onBlur={(event) => {
                  if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== button.current) setOpen(false);
                }}>
                <AutomaticSwitches group={group} first={reason} />
              </div>, document.body,
            )}
          </span>
        )}
      </div>
      <p className="pb-1 text-ink-2 sm:pl-[26px]">
        {reason === "limitReset"
          ? "The usage limit reset. I asked the agent to resume where it stopped."
          : "This thread still has open requests. I asked the agent to continue."}
      </p>
    </div>
  );
}

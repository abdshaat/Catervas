import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { AgentView } from "@catervas/daemon";
import { TriangleAlert } from "lucide-react";
import { askedWords, saidWhy, unsaidOf } from "@catervas/core";

type Asked = Pick<AgentView["pendingPermissions"][number], "tool" | "toolKind" | "input" | "inputCut" | "warnings" | "askedBy">;

/** What the person must know before they allow a step, beside its answers. */
export function AskedWarnings({ warnings }: { warnings: readonly string[] | undefined }) {
  return warnings?.map((words) => (
    <p key={words} className="mt-2 flex gap-1.5 text-[13px] text-wait-ink">
      <TriangleAlert size={14} aria-hidden className="mt-[3px] shrink-0" />
      <span className="min-w-0">
        <span className="font-medium">Warning:</span> {words}
      </span>
    </p>
  ));
}

/** What the agent asks to do, after "wants to": in plain words, and exactly what it does that with. */
export function AskedWhat({ asked, oneLine = false }: { asked: Pick<Asked, "tool" | "toolKind">; oneLine?: boolean }) {
  const words = askedWords(asked);
  const exact = words === null ? asked.tool : words.exact;
  return (
    <span title={asked.tool}>
      {words?.does}
      {words !== null && exact !== null && " "}
      {exact !== null && <span className={`font-mono text-[12px] ${oneLine ? "" : "whitespace-pre-wrap [overflow-wrap:anywhere]"}`}>{exact}</span>}
    </span>
  );
}

/** Why the agent runs a command, in its own words. They are a claim, so the line says whose words they are. */
export function AskedWhy({ asked }: { asked: Asked }) {
  const why = saidWhy(asked);
  return why === null ? null : <p className="mt-1 text-[12px] text-ink-2 [overflow-wrap:anywhere]">The agent's reason: {why}</p>;
}

/** What a step was given and its question does not say, such as the address and the text of an email. */
export function AskedFields({ permission }: { permission: Asked }) {
  const fields = unsaidOf(permission);
  if (fields.length === 0) return null;
  return (
    <dl className="mt-2 rounded-md bg-sunken px-3 py-2 text-[12px] text-ink">
      {fields.map(({ name, value }) => (
        <div key={name} className="py-0.5">
          {name !== "" && <dt className="text-ink-3">{name}</dt>}
          <dd className="font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
      {permission.inputCut && <p className="pt-1 text-ink-3">This is only the start. Open the step in the conversation to read the rest.</p>}
    </dl>
  );
}

/**
 * A question with all of the step that it is about, as Home and Waiting on you show it beside its answers. A person
 * must be able to read all of what they allow, so nothing is cut: a long step scrolls, and a line says so.
 */
export function AskedStep({ permission, className, who, children }: { permission: Asked; /** Its greatest height. */ className: string; /** The name of the agent that asks. */ who?: ReactNode; /** Other words than the step's own. */ children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const shown = box.current;
    if (!shown) return;
    const measure = () => setMore(shown.scrollHeight > shown.clientHeight + 1);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(shown);
    return () => watch.disconnect();
  }, [permission.tool, permission.input]);
  return (
    <>
      <div ref={box} className={`overflow-y-auto ${className}`} {...(more && { tabIndex: 0, role: "group", "aria-label": "The whole step" })}>
        <p className="text-[13px] whitespace-pre-wrap [overflow-wrap:anywhere]">
          {children ?? (
            <>
              {permission.askedBy !== undefined && "A subagent of "}
              {who} wants to <AskedWhat asked={permission} />
            </>
          )}
        </p>
        <AskedWhy asked={permission} />
        <AskedFields permission={permission} />
        {permission.toolKind === "edit" && <p className="mt-1 text-[12px] text-ink-3">The conversation shows the lines that change.</p>}
      </div>
      {more && <p className="mt-1 text-[12px] text-ink-3">Scroll to read all of it.</p>}
      <AskedWarnings warnings={permission.warnings} />
    </>
  );
}

import { ArrowUpRight, FileX, type LucideIcon } from "lucide-react";
import type { OutsideLink } from "@catervas/core";
import { ServiceLogo } from "./Catalog";
import { MAKE_ICON } from "./itemIcon";
import { store, useCatervas } from "./store";
import { Button, buttonClass } from "./ui";
import { guidesOf, itemsOf, type Makeable } from "./workspaceItems";

/**
 * What a card in a conversation can be. Slides and creatives left Catervas on 13 December 2026, and spreadsheets in
 * December 2026, but an older conversation still names them.
 */
export type ItemCardKind = Makeable | "spreadsheet" | "slides" | "creative";

export const KIND_WORD: Record<ItemCardKind, string> = { page: "Page", sheet: "Sheet", whiteboard: "Whiteboard", spreadsheet: "Spreadsheet", slides: "Slides", creative: "Creative" };

/** True for a spreadsheet, slides or a creative, which left Catervas. */
export function leftCatervas(kind: ItemCardKind): kind is "spreadsheet" | "slides" | "creative" {
  return kind === "spreadsheet" || kind === "slides" || kind === "creative";
}

/** A card's symbol and its colour. Spreadsheets, slides and creatives that left show a grey symbol of a file that is gone. */
export function itemCardLook(kind: ItemCardKind): { Icon: LucideIcon; tone: string } {
  return leftCatervas(kind) ? { Icon: FileX, tone: "text-ink-3" } : { Icon: MAKE_ICON[kind], tone: "text-ink-2" };
}

/** What a card says of an item that is no longer there. */
export function goneWords(kind: ItemCardKind, what: string, since: boolean): string {
  return leftCatervas(kind) ? `${what}, left Catervas` : since ? `${what}, deleted since` : `${what}, deleted`;
}

/** What a changed item is now: its current name and emoji, or that it has been deleted since. */
export function useItemNow(groupId: string, itemId: string, name: string): { name: string; emoji: string | null; gone: boolean } {
  const group = useCatervas().groups.find((each) => each.id === groupId);
  const items = group ? itemsOf(group) : null;
  // While the workspace's list is not known, the card shows the item as it was and can still be opened.
  if (items === null) return { name, emoji: null, gone: false };
  const now = items.find((each) => each.id === itemId);
  return now ? { name: now.name, emoji: now.emoji ?? null, gone: false } : { name, emoji: null, gone: true };
}

/**
 * A page the agent made or changed during its reply, as a card under the reply
 * with a button that opens it (owner, 26 November 2026). A guide of the Context center shows no card, unless the agent
 * showed it with show_in_chat because the person asked: Catervas notes no change to a guide since 25 December 2026, but
 * an older conversation still holds some.
 */
export function ChangedItemCard({
  groupId,
  itemId,
  name,
  kind,
  made,
  shown = false,
}: {
  groupId: string;
  itemId: string;
  name: string;
  kind: ItemCardKind;
  made: boolean;
  /** True for an item the agent only showed with show_in_chat, which it did not make or change. */
  shown?: boolean;
}) {
  const now = useItemNow(groupId, itemId, name);
  const group = useCatervas().groups.find((each) => each.id === groupId);
  if (!shown && group && guidesOf(group).some((each) => each.id === itemId)) return null;
  const { Icon, tone } = itemCardLook(kind);
  const what = KIND_WORD[kind];
  const gone = now.gone || leftCatervas(kind);
  return (
    <div className="panel flex max-w-full items-center gap-2.5 px-2.5 py-1.5 sm:max-w-[24rem]" role="group" aria-label={`${what} from the agent: ${now.name}`}>
      <span className={`flex size-6 shrink-0 items-center justify-center rounded-md bg-sunken ${tone}`} aria-hidden>
        {now.emoji ? <span className="text-[13px] leading-none">{now.emoji}</span> : <Icon size={14} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium leading-tight text-ink" title={now.name}>
          {now.name}
        </p>
        <p className="text-[11.5px] leading-tight text-ink-3">
          {gone ? goneWords(kind, what, true) : shown ? `${what} in Catervas` : `${what} ${made ? "made" : "changed"} in Catervas`}
        </p>
      </div>
      {!gone && (
        <Button dense className="shrink-0" icon={<ArrowUpRight size={13} aria-hidden />} onClick={() => store.showItem(groupId, itemId)}>
          Open
        </Button>
      )}
    </div>
  );
}

/** A page in another service, such as Notion, that the agent made or changed, with a button that opens it there. */
export function OutsideLinkCard({ link }: { link: OutsideLink }) {
  return (
    <div className="panel flex max-w-full items-center gap-2.5 px-2.5 py-1.5 sm:max-w-[24rem]" role="group" aria-label={`Notion page from the agent: ${link.title}`}>
      <ServiceLogo name="notion" size={24} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium leading-tight text-ink" title={link.title}>
          {link.title}
        </p>
        <p className="text-[11.5px] leading-tight text-ink-3">Notion page</p>
      </div>
      <a href={link.url} target="_blank" rel="noopener noreferrer" className={`${buttonClass({ dense: true })} shrink-0`}>
        <ArrowUpRight size={13} aria-hidden />
        Open in Notion
      </a>
    </div>
  );
}

import type { ComponentType } from "react";
import { BookOpenText, BriefcaseBusiness, CodeXml, Megaphone, Sparkles, Wallet } from "lucide-react";
import type { FirstUseChoice } from "@catervas/daemon";
import { lineSymbol, type SymbolProps } from "./placeSymbols";

/**
 * The symbols of the kinds of project that a new workspace can be for, on the first-use card and New workspace. Plain
 * line drawings like every other symbol of the dashboard (owner, 20 December 2026); see src/placeSymbols.tsx.
 */

/** Software: code between angle brackets. */
export const SoftwareSymbol = lineSymbol(CodeXml);

/** Client work: a briefcase. */
export const ClientSymbol = lineSymbol(BriefcaseBusiness);

/** Marketing: a megaphone. */
export const MarketingSymbol = lineSymbol(Megaphone);

/** Finance: a wallet. */
export const FinanceSymbol = lineSymbol(Wallet);

/** Research and writing: an open book with writing. */
export const ResearchSymbol = lineSymbol(BookOpenText);

/** Something else: sparks. */
export const OtherSymbol = lineSymbol(Sparkles);

export const PROJECT_SYMBOLS: Record<FirstUseChoice, ComponentType<SymbolProps>> = {
  software: SoftwareSymbol,
  finance: FinanceSymbol,
  content: ResearchSymbol,
  marketing: MarketingSymbol,
  client: ClientSymbol,
  other: OtherSymbol,
};

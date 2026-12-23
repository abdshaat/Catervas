import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "./ui";

/** A small button that copies a command, and says so for a moment. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Button
      variant="quiet"
      dense
      icon={copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : `Copy “${text}”`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 2000);
        } catch {
          // Without the clipboard (an address that is not secure), the title still shows the command.
          window.prompt("Copy this command:", text);
        }
      }}
    >
      <span className="max-sm:sr-only">{copied ? "Copied" : "Copy command"}</span>
    </Button>
  );
}

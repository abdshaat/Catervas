import { useState } from "react";

const fields = ["name", "message", "program"] as const;
type Field = typeof fields[number];

// Keep the original message key so an update preserves a task typed before it.
export function readStartField(field: Field): string {
  try {
    return sessionStorage.getItem("catervas.start-" + field) ?? "";
  } catch {
    return "";
  }
}

export function writeStartField(field: Field, value: string) {
  try {
    const key = "catervas.start-" + field;
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    // The parent still keeps the draft across screens when storage is blocked.
  }
}

export function clearStartDraft() {
  for (const field of fields) writeStartField(field, "");
}

function useField(field: Field) {
  const [value, setValue] = useState(() => readStartField(field));
  return [value, (next: string) => {
    setValue(next);
    writeStartField(field, next);
  }] as const;
}

export function useStartDraft() {
  const [name, setName] = useField("name");
  const [text, setText] = useField("message");
  const [chosen, setChosen] = useField("program");
  return { name, setName, text, setText, chosen, setChosen };
}

export type StartDraft = ReturnType<typeof useStartDraft>;

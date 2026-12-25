/** Made-up lines of Claude Code's session records, for the tests of the token counts. */

interface Line {
  tools?: string[];
  at?: string;
  model?: string;
  text?: string;
  input?: number;
  cacheWrite?: number;
  cacheRead?: number;
  output?: number;
  thinking?: number;
}

const usageOf = ({ input = 0, cacheWrite = 0, cacheRead = 0, output = 0, thinking = 0 }: Line) => ({
  input_tokens: input,
  cache_creation_input_tokens: cacheWrite,
  cache_read_input_tokens: cacheRead,
  output_tokens: output,
  output_tokens_details: { thinking_tokens: thinking },
});

/** One request, as Claude Code writes it: a line for each part of the answer, and the same token counts in every line. */
export function requestLines(id: string, line: Line): string {
  const { tools = [], at = "2026-12-20T10:00:00.000Z", model = "claude-opus-5-5", text = "Good" } = line;
  const blocks = [{ type: "thinking", thinking: "" }, ...(tools.length === 0 ? [{ type: "text", text }] : tools.map((name) => ({ type: "tool_use", id: `${id}-${name}`, name, input: { text } })))];
  return blocks.map((block) => `${JSON.stringify({ type: "assistant", requestId: id, timestamp: at, message: { id: `msg_${id}`, model, content: [block], usage: usageOf(line) } })}\n`).join("");
}

/** A call that made a summary of a long conversation: what was sent, and what came back. */
export function callLines(id: string, line: Line): string {
  const { at = "2026-12-20T10:00:00.000Z", model = "claude-opus-5-5" } = line;
  return [
    { type: "attachment", timestamp: at, attachment: { type: "model_call", source: "compact", sent: { model } } },
    { type: "attachment", timestamp: at, attachment: { type: "model_call", source: "compact", came: { requestId: id, usage: usageOf(line) } } },
  ].map((each) => `${JSON.stringify(each)}\n`).join("");
}

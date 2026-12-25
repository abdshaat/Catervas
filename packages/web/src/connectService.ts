/*
 * A message that asks an agent to connect a service itself. Since 25 December 2026 Catervas has no connectors of its
 * own (owner): the agent's program connects services, and keeps the sign-in in the agent's own folder. So a button for
 * it opens a new thread with this message.
 */

/** Ask for one service by its name, such as "Notion", with an account of its own for this workspace. */
export function connectMessage(service: string, place: string): string {
  return `Connect ${service} with my account for ${place}. Use your own MCP connection for it, not a connection of my AI account. Give me the sign-in link here.`;
}

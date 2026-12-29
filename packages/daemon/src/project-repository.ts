/** What the chat says about the repository of an agent whose project folder is empty. */
export type ProjectRepository =
  | { state: "next"; fullName: string }
  | { state: "choose"; fullNames: string[] }
  | { state: "copying"; fullName: string }
  | { state: "failed"; fullName: string; reason: string };

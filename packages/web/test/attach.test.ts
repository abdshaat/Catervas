import { describe, expect, it } from "vitest";
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, MAX_VIDEO_BYTES, attachmentNoteLine, type StoredEvent } from "@catervas/core";
import { allUploaded, chooseFiles, dragHoldsFiles, droppedFiles, forAnotherAgent, takeBack, uploadChosen, type Attached } from "../src/attach";
import { buildTranscript } from "../src/chatLogic";

const file = (name: string, text = "# hi") => new File([text], name);
/** A file of this many bytes, without holding them, so that a 21 MB file costs nothing to make. */
const sized = (name: string, bytes: number) => Object.defineProperty(new File([""], name), "size", { value: bytes });
const attached = (name: string, bytes = 4, id: string | null = "u1"): Attached => ({ key: name, name, bytes, group: "text", id });

describe("attaching files", () => {
  it("notices a drag that holds files, and ignores dragged text", () => {
    expect(dragHoldsFiles(["Files"])).toBe(true);
    expect(dragHoldsFiles(["text/plain"])).toBe(false);
    expect(dragHoldsFiles(undefined)).toBe(false);
  });

  it("takes every accepted kind, in order, after those already attached, each in its group", () => {
    const result = chooseFiles([file("budget.xlsx"), file("deck.pptx"), file("photo.JPG"), file("contract.pdf")], [attached("a.md")]);
    expect(result.chosen.map((each) => [each.attached.name, each.attached.group, each.attached.id])).toEqual([
      ["budget.xlsx", "table", null],
      ["deck.pptx", "slides", null],
      ["photo.JPG", "picture", null],
      ["contract.pdf", "document", null],
    ]);
    expect(result.refused).toEqual([]);
  });

  it("refuses another kind, and a kind with macros, with a plain sentence, and keeps the rest", () => {
    const one = chooseFiles([file("setup.exe")], []);
    expect(one.chosen).toEqual([]);
    expect(one.refused[0]).toContain("Catervas accepts PDF, Word, Excel and PowerPoint files");
    const mixed = chooseFiles([file("a.md"), file("b.docm"), file("c.zip")], []);
    expect(mixed.chosen.map((each) => each.attached.name)).toEqual(["a.md"]);
    expect(mixed.refused[0]).toMatch(/^b\.docm: .*macros/);
    expect(mixed.refused[1]).toMatch(/^c\.zip: /);
  });

  it("refuses a file over 20 MB before sending anything", () => {
    expect(chooseFiles([sized("big.pdf", MAX_ATTACHMENT_BYTES)], []).chosen).toHaveLength(1);
    const result = chooseFiles([sized("huge.pdf", 21 * 1024 * 1024)], []);
    expect(result.chosen).toEqual([]);
    expect(result.refused[0]).toBe("That file is larger than 20 MB, which is the most that can be attached.");
  });

  it("takes a video of up to 500 MB, and refuses a larger one before sending anything", () => {
    const result = chooseFiles([sized("demo.mp4", MAX_VIDEO_BYTES), sized("Holiday.MOV", 60 * 1024 * 1024)], []);
    expect(result.chosen.map((each) => [each.attached.name, each.attached.group])).toEqual([["demo.mp4", "video"], ["Holiday.MOV", "video"]]);
    expect(result.refused).toEqual([]);
    expect(chooseFiles([sized("film.mp4", MAX_VIDEO_BYTES + 1)], []).refused).toEqual(["That video is larger than 500 MB, which is the most that can be attached."]);
  });

  it("adds the same file only once, and stops at the most a message can carry", () => {
    expect(chooseFiles([file("a.md", "# hi")], [attached("a.md", 4)]).chosen).toEqual([]);
    const full = Array.from({ length: MAX_ATTACHMENTS }, (_, i) => attached(`f${i}.md`));
    const result = chooseFiles([file("extra.md")], full);
    expect(result.chosen).toEqual([]);
    expect(result.refused[0]).toContain("at most");
  });

  it("uploads each file on its own, and gives the id back, or Catervas's sentence for one it refused", async () => {
    const { chosen } = chooseFiles([file("good.pdf"), file("renamed.pdf")], []);
    const done: [string, string][] = [];
    const failed: [string, string][] = [];
    await uploadChosen(
      chosen,
      async (each) => {
        if (each.name === "renamed.pdf") throw new Error("That file's name ends in .pdf, but the file inside is not a PDF file, so it was not attached.");
        return { id: `id-${each.name}` };
      },
      { done: (key, id) => done.push([key, id]), failed: (key, sentence) => failed.push([key, sentence]) },
    );
    expect(done).toEqual([[chosen[0]!.attached.key, "id-good.pdf"]]);
    expect(failed).toEqual([[chosen[1]!.attached.key, "renamed.pdf: That file's name ends in .pdf, but the file inside is not a PDF file, so it was not attached."]]);
  });

  it("lets the message go only once every file has its id", () => {
    expect(allUploaded([attached("a.md"), attached("b.md", 4, null)])).toBe(false);
    expect(allUploaded([attached("a.md")])).toBe(true);
    expect(allUploaded([])).toBe(true);
  });

  it("takes what a drop holds, as the chat does when a file is dropped on it", () => {
    const drop = { types: ["Files"], files: [file("dropped.md", "# dropped"), file("song.mp3")] };
    expect(dragHoldsFiles(drop.types)).toBe(true);
    const result = chooseFiles(droppedFiles(drop), []);
    expect(result.chosen.map((each) => each.attached.name)).toEqual(["dropped.md"]);
    expect(result.refused).toHaveLength(1);
    expect(droppedFiles(null)).toEqual([]);
  });
});

describe("a sent message with files", () => {
  it("shows what the person wrote, and the files as chips rather than the note for the agent", () => {
    const note = [
      "The person attached this file to the message. Read it before you answer:",
      attachmentNoteLine({ name: "budget.xlsx", size: "2.4 MB", path: "/work/attachments/1a/budget.xlsx" }),
      "If you change a file, save the result under a new name beside it. Never overwrite the file the person sent.",
    ].join("\n");
    const events: StoredEvent[] = [
      { seq: 1, sessionId: "s", ts: 0, event: { type: "message.delta", role: "user", text: `Add a total\n\n${note}` } },
    ];
    const [item] = buildTranscript(events, "s").items;
    expect(item).toMatchObject({ kind: "user", text: "Add a total", files: [{ name: "budget.xlsx", size: "2.4 MB" }] });
  });
});

describe("a message the agent refused", () => {
  it("gives its files back to the box, before any attached since, each to be uploaded again", () => {
    const pdf = file("contract.pdf");
    const sent = [attached("contract.pdf", 4, "used-1"), attached("lost.md", 4, "used-2")];
    const since = [attached("later.md", 4, "u9")];
    const held = new Map([["contract.pdf", pdf]]);
    const result = takeBack(sent, since, (key) => held.get(key));
    expect(result.attached.map((each) => [each.name, each.id])).toEqual([
      ["contract.pdf", null],
      // The browser no longer holds this one, so it goes back as it was, and Catervas asks for it again.
      ["lost.md", "used-2"],
      ["later.md", "u9"],
    ]);
    expect(result.again.map((each) => [each.attached.name, each.file])).toEqual([["contract.pdf", pdf]]);
    expect(allUploaded(result.attached)).toBe(false);
  });

  it("uploads the files in the box again for another agent, under new keys, and lets go of ones it no longer holds", () => {
    const pdf = file("contract.pdf");
    const held = new Map([["contract.pdf", pdf]]);
    const result = forAnotherAgent([attached("contract.pdf", 4, "for-first-agent"), attached("lost.md")], (key) => held.get(key));
    expect(result.attached.map((each) => [each.name, each.id])).toEqual([["contract.pdf", null]]);
    // A late answer to the first agent's upload names the old key, so it can never be taken for the new upload.
    expect(result.attached[0]!.key).not.toBe("contract.pdf");
    expect(result.again.map((each) => [each.attached.key, each.file])).toEqual([[result.attached[0]!.key, pdf]]);
    expect(allUploaded(result.attached)).toBe(false);
  });

  it("does not put a file back twice", () => {
    const one = attached("a.md", 4, null);
    expect(takeBack([one], [one], () => file("a.md")).attached).toEqual([one]);
  });
});

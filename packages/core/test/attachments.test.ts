import { describe, expect, it } from "vitest";
import {
  ACCEPTED_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  MAX_VIDEO_BYTES,
  attachmentBytesProblem,
  attachmentKind,
  attachmentNoteLine,
  attachmentProblem,
  attachmentSize,
  readAttachmentNote,
  safeAttachmentName,
  wrongKindSentence,
  zipEntryNames,
} from "../src/attachments.js";
import { join, samples, zipOf } from "./samples.js";

describe("the kinds of file a message can carry", () => {
  it("are the seventeen the design names, ten kinds of video, archives and code, each in a group", () => {
    expect(ACCEPTED_ATTACHMENTS.filter((each) => (each.group as string) !== "code" && (each.group as string) !== "archive").map((each) => each.extension).sort()).toEqual(
      [".pdf", ".docx", ".xlsx", ".pptx", ".doc", ".xls", ".ppt", ".csv", ".tsv", ".txt", ".md", ".json", ".png", ".jpg", ".jpeg", ".webp", ".gif",
        ".mp4", ".m4v", ".mov", ".webm", ".mkv", ".avi", ".wmv", ".mpg", ".mpeg", ".3gp"].sort(),
    );
    expect(attachmentKind("budget.XLSX")?.group).toBe("table");
    expect(attachmentKind("deck.ppt")?.group).toBe("slides");
    expect(attachmentKind("photo.jpeg")?.extension).toBe(".jpeg");
    expect(attachmentKind("notes.json")?.group).toBe("text");
    expect(attachmentKind("contract.pdf")?.group).toBe("document");
    expect(attachmentKind("cat.webp")?.group).toBe("picture");
    expect(attachmentKind("Holiday.MOV")?.group).toBe("video");
    expect(attachmentKind("clip.mpeg")?.extension).toBe(".mpeg");
  });

  it("refuse any other ending, and a name that is only an ending", () => {
    expect(attachmentProblem("notes.md", 10)).toBeNull();
    expect(attachmentProblem("NOTES.MD", 10)).toBeNull();
    expect(attachmentProblem("setup.exe", 10)).toBe(wrongKindSentence());
    expect(attachmentProblem("archive.rar", 10)).toBe(wrongKindSentence());
    // A drawing can hold a script, and a script of Windows runs with one press.
    for (const name of ["drawing.svg", "setup.bat", "setup.ps1"]) expect(attachmentProblem(name, 10)).toBe(wrongKindSentence());
    expect(attachmentProblem("song.mp3", 10)).toBe(wrongKindSentence());
    expect(attachmentProblem(".md", 10)).not.toBeNull();
  });

  it("refuse the kinds with macros with a sentence that says what to do", () => {
    for (const [given, instead] of [["report.docm", ".docx"], ["budget.XLSM", ".xlsx"], ["deck.pptm", ".pptx"]] as const) {
      const problem = attachmentProblem(given, 10);
      expect(problem).toContain("macros");
      expect(problem).toContain(`Save it as ${instead} first`);
    }
  });

  it("refuse a file over 20 MB, by its size alone", () => {
    expect(MAX_ATTACHMENT_BYTES).toBe(20 * 1024 * 1024);
    expect(attachmentProblem("a.pdf", MAX_ATTACHMENT_BYTES)).toBeNull();
    expect(attachmentProblem("a.pdf", 21 * 1024 * 1024)).toContain("larger than 20 MB");
  });

  it("let only a video be larger than 20 MB, up to 500 MB", () => {
    expect(MAX_VIDEO_BYTES).toBe(500 * 1024 * 1024);
    for (const { extension, group } of ACCEPTED_ATTACHMENTS) {
      const problem = attachmentProblem(`a${extension}`, MAX_ATTACHMENT_BYTES + 1);
      if (group === "video") expect([extension, problem]).toEqual([extension, null]);
      else expect(problem).toContain("larger than 20 MB");
    }
    expect(attachmentProblem("a.mp4", MAX_VIDEO_BYTES)).toBeNull();
    expect(attachmentProblem("a.mp4", MAX_VIDEO_BYTES + 1)).toBe("That video is larger than 500 MB, which is the most that can be attached.");
  });

  it("can be held to a smaller limit, for a way in that carries less", () => {
    expect(attachmentProblem("a.mp4", MAX_ATTACHMENT_BYTES + 1, MAX_ATTACHMENT_BYTES)).toContain("larger than 20 MB");
  });
});

describe("code files and archives (user test, December 2026)", () => {
  it("can be attached, as text that the agent reads", () => {
    for (const name of ["app.js", "app.ts", "view.tsx", "main.py", "page.html", "style.css", "server.log", "config.yml", "config.yaml", "query.sql", "run.sh", "Main.java", "main.go", "lib.rs", "data.xml", "settings.toml"]) {
      expect([name, attachmentBytesProblem(name, samples.text("one line\n"))]).toEqual([name, null]);
      expect([name, attachmentKind(name)?.group]).toEqual([name, "code"]);
      // The browser is told that it is plain text, so that no page of a file runs.
      expect([name, attachmentKind(name)?.type]).toEqual([name, "text/plain"]);
    }
    expect(attachmentBytesProblem("app.js", samples.program())).toContain("not a");
  });

  it("takes a whole zip archive, and nothing that only has its name", () => {
    expect(attachmentBytesProblem("site.zip", zipOf({ "index.html": "<p>hi</p>" }))).toBeNull();
    expect(attachmentKind("site.zip")?.group).toBe("archive");
    expect(attachmentBytesProblem("site.zip", samples.program())).toContain("not a zip archive");
    expect(attachmentBytesProblem("site.zip", zipOf({ "index.html": "<p>hi</p>" }).subarray(0, 40))).toContain("not a zip archive");
  });

  it("are named where Catervas says what it accepts", () => {
    expect(wrongKindSentence()).toMatch(/code/);
    expect(wrongKindSentence()).toMatch(/\.zip/);
  });
});

describe("a file's bytes", () => {
  it("are recognised for every accepted kind", () => {
    const good: [string, Uint8Array][] = [
      ["a.pdf", samples.pdf()],
      ["a.docx", samples.docx()],
      ["a.xlsx", samples.xlsx()],
      ["a.pptx", samples.pptx()],
      ["a.doc", samples.olderOffice()],
      ["a.xls", samples.olderOffice()],
      ["a.ppt", samples.olderOffice()],
      ["a.csv", samples.text("name,total\nmilk,2\n")],
      ["a.tsv", samples.text("name\ttotal\r\nmilk\t2\r\n")],
      ["a.txt", samples.text("Hello\fworld\u001b[0m")],
      ["a.md", samples.text("# Plans\n")],
      ["a.json", samples.text('{"a":1}')],
      ["a.png", samples.png()],
      ["a.jpg", samples.jpeg()],
      ["a.jpeg", samples.jpeg()],
      ["a.webp", samples.webp()],
      ["a.gif", samples.gif()],
      ["a.mp4", samples.mp4()],
      ["a.m4v", samples.mp4()],
      ["a.3gp", samples.mp4()],
      ["a.mov", samples.quicktime()],
      ["old.mov", samples.olderQuicktime()],
      ["a.webm", samples.webm()],
      ["a.mkv", samples.matroska()],
      ["a.avi", samples.avi()],
      ["a.wmv", samples.wmv()],
      ["a.mpg", samples.mpeg()],
      ["a.mpeg", samples.mpeg()],
    ];
    for (const [name, bytes] of good) expect([name, attachmentBytesProblem(name, bytes)]).toEqual([name, null]);
  });

  it("must be the kind the name ends with: a program renamed to .pdf is refused", () => {
    expect(attachmentBytesProblem("contract.pdf", samples.program())).toBe(
      "That file's name ends in .pdf, but the file inside is not a PDF file, so it was not attached.",
    );
    expect(attachmentBytesProblem("photo.png", samples.jpeg())).toContain("not a PNG picture file");
    expect(attachmentBytesProblem("a.doc", samples.pdf())).toContain("not an older Word file");
  });

  it("of a video must be a video of that kind", () => {
    expect(attachmentBytesProblem("a.mp4", samples.program())).toBe(
      "That file's name ends in .mp4, but the file inside is not an MP4 video file, so it was not attached.",
    );
    expect(attachmentBytesProblem("a.mp4", samples.webm())).toContain("not an MP4 video file");
    expect(attachmentBytesProblem("a.webm", samples.matroska())).toContain("not a WebM video file");
    expect(attachmentBytesProblem("a.avi", samples.webp())).toContain("not an AVI video file");
    expect(attachmentBytesProblem("a.mov", samples.text("plain words"))).toContain("not a QuickTime video file");
  });

  it("of a video are known from its opening alone, with its whole size given beside it", () => {
    expect(attachmentBytesProblem("a.mp4", samples.mp4(), MAX_VIDEO_BYTES)).toBeNull();
    expect(attachmentBytesProblem("a.mp4", samples.mp4(), MAX_VIDEO_BYTES + 1)).toContain("larger than 500 MB");
  });

  it("of a newer Office kind must hold that kind's part, not another's", () => {
    expect(attachmentBytesProblem("a.docx", samples.xlsx())).toContain("not a Word file");
    expect(attachmentBytesProblem("a.xlsx", samples.pptx())).toContain("not an Excel file");
    expect(attachmentBytesProblem("a.pptx", zipOf({ "hello.txt": "hi" }))).toContain("not a PowerPoint file");
    // Cut short, the archive's list of what it holds is gone.
    const whole = samples.docx();
    expect(attachmentBytesProblem("a.docx", whole.subarray(0, whole.length - 30))).toContain("not a Word file");
  });

  it("of a .docx that holds macros are refused, though the name says it has none", () => {
    expect(attachmentBytesProblem("a.docx", samples.docx({ "word/vbaProject.bin": "macro" }))).toContain("holds macros");
    expect(attachmentBytesProblem("a.xlsx", samples.xlsx({ "xl/vbaProject.bin": "macro" }))).toContain("holds macros");
  });

  it("of a text kind may be in an older way of storing text, but not hold bytes no text holds", () => {
    // "Café" as Windows stores it, in one byte a letter, is not UTF-8 and is accepted unchanged.
    expect(attachmentBytesProblem("table.csv", new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x2c, 0x31, 0x0a]))).toBeNull();
    // Text in two bytes a character, as Excel saves "Unicode text", opens with a mark that says so.
    expect(attachmentBytesProblem("table.txt", new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x0a, 0x00]))).toBeNull();
    expect(attachmentBytesProblem("notes.md", samples.program())).toContain("not a Markdown file");
    expect(attachmentBytesProblem("data.json", samples.png())).toContain("not a JSON file");
  });

  it("are read from a zip archive with a comment after its end", () => {
    expect(zipEntryNames(zipOf({ "a.txt": "a", "b/c.xml": "c" }, "a comment"))).toEqual(["a.txt", "b/c.xml"]);
    expect(zipEntryNames(join(samples.pdf()))).toBeNull();
  });
});

describe("a file's name", () => {
  it("is cut down to a safe last part, and keeps its ending", () => {
    expect(safeAttachmentName("../../etc/passwd.md")).toBe("passwd.md");
    expect(safeAttachmentName("../../x.docx")).toBe("x.docx");
    expect(safeAttachmentName("C:\\Users\\me\\plan.md")).toBe("plan.md");
    expect(safeAttachmentName("..hidden.md")).toBe("hidden.md");
    expect(safeAttachmentName("a\u0000b|c.md")).toBe("a-b-c.md");
    expect(safeAttachmentName(".md")).toBe("document.md");
    expect(safeAttachmentName("Budget 2026 (draft).XLSX")).toBe("Budget 2026 (draft).xlsx");
    expect(safeAttachmentName("photo.jpeg")).toBe("photo.jpeg");
    expect(safeAttachmentName(`${"x".repeat(300)}.pptx`).length).toBeLessThanOrEqual(105);
  });
});

describe("the note under a message", () => {
  it("is read back into what the person wrote and the files", () => {
    const note = [
      "The person attached these files to the message. Read them before you answer:",
      attachmentNoteLine({ name: "budget (draft).xlsx", size: "2.4 MB", path: "/work/attachments/1a/budget (draft).xlsx" }),
      attachmentNoteLine({ name: "notes.md", size: "12 KB", path: "/work/attachments/2b/notes.md" }),
      "If you change a file, save the result under a new name beside it. Never overwrite the file the person sent.",
    ].join("\n");
    expect(readAttachmentNote(`Add a total\n\n${note}`)).toEqual({
      body: "Add a total",
      files: [
        { name: "budget (draft).xlsx", size: "2.4 MB", path: "/work/attachments/1a/budget (draft).xlsx" },
        { name: "notes.md", size: "12 KB", path: "/work/attachments/2b/notes.md" },
      ],
    });
    expect(readAttachmentNote(note).body).toBe("");
    expect(readAttachmentNote("Just words")).toEqual({ body: "Just words", files: [] });
  });

  it("gives sizes in words", () => {
    expect(attachmentSize(500)).toBe("500 bytes");
    expect(attachmentSize(12 * 1024)).toBe("12 KB");
    expect(attachmentSize(2.4 * 1024 * 1024)).toBe("2.4 MB");
    expect(attachmentSize(15 * 1024 * 1024)).toBe("15 MB");
  });
});

describe("archive directory boundaries", () => {
  it("accepts the longest ZIP comment even when the archive starts inside another buffer", () => {
    const archive = zipOf({ "report.txt": "hello" }, "x".repeat(65535));
    const surrounded = join(new Uint8Array([1]), archive, new Uint8Array([2]));
    expect(zipEntryNames(surrounded.subarray(1, -1))).toEqual(["report.txt"]);
  });

  it("rejects an invalid directory offset and a name that extends beyond the archive", () => {
    const archive = zipOf({ "report.txt": "hello" });
    const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
    const offset = archive.length - 6;
    const directory = view.getUint32(offset, true);
    view.setUint32(offset, archive.length, true);
    expect(zipEntryNames(archive)).toBeNull();
    view.setUint32(offset, directory, true);
    view.setUint16(directory + 28, 65535, true);
    expect(zipEntryNames(archive)).toBeNull();
  });
});

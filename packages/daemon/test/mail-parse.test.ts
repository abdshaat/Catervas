import { describe, expect, it } from "vitest";
import { addresses, decodeWords, parseMail } from "../src/mail-parse.js";

/* Reading raw emails of a workspace's own domains into what the agents read. */

const bytes = (text: string) => new TextEncoder().encode(text);

describe("reading a raw email", () => {
  it("reads a plain email's sender, recipients, subject, date and words", () => {
    const mail = parseMail(
      bytes(
        [
          'From: "Reyes, Dana" <Dana@Example.com>',
          "To: support@acme.com, Sam <sam@acme.com>",
          "Cc: billing@acme.com",
          "Subject: Invoice",
          " 4417 is late",
          "Date: Sat, 05 Dec 2026 09:12:00 +0000",
          "Message-ID: <abc@example.com>",
          "",
          "Hello there.",
        ].join("\r\n"),
      ),
    );
    expect(mail.from).toEqual({ name: "Reyes, Dana", email: "dana@example.com" });
    expect(mail.to).toEqual([
      { name: null, email: "support@acme.com" },
      { name: "Sam", email: "sam@acme.com" },
    ]);
    expect(mail.cc).toEqual([{ name: null, email: "billing@acme.com" }]);
    expect(mail.subject).toBe("Invoice 4417 is late");
    expect(mail.date).toBe(Date.UTC(2026, 11, 5, 9, 12));
    expect(mail.messageId).toBe("abc@example.com");
    expect(mail.text).toBe("Hello there.");
  });

  it("decodes encoded words, quoted-printable and base64 parts, and lists attachments", () => {
    const raw = [
      "From: =?UTF-8?B?SsO8cmdlbg==?= <j@example.de>",
      "To: support@acme.com",
      "Subject: =?utf-8?Q?Gr=C3=BC=C3=9Fe?= =?utf-8?Q?_aus_Berlin?=",
      "MIME-Version: 1.0",
      'Content-Type: multipart/mixed; boundary="outer"',
      "",
      "--outer",
      'Content-Type: multipart/alternative; boundary="inner"',
      "",
      "--inner",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "Sch=C3=B6ne Gr=C3=BC=",
      "=C3=9Fe.",
      "--inner",
      "Content-Type: text/html; charset=utf-8",
      "",
      "<p>ignored when plain text exists</p>",
      "--inner--",
      "--outer",
      'Content-Type: application/pdf; name="rechnung.pdf"',
      "Content-Disposition: attachment; filename*=utf-8''Rechnung%20Dezember.pdf",
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from("PDF-BYTES").toString("base64"),
      "--outer--",
      "",
    ].join("\r\n");
    const mail = parseMail(bytes(raw));
    expect(mail.from).toEqual({ name: "Jürgen", email: "j@example.de" });
    expect(mail.subject).toBe("Grüße aus Berlin");
    expect(mail.text).toBe("Schöne Grüße.");
    expect(mail.attachments).toEqual([{ name: "Rechnung Dezember.pdf", type: "application/pdf", size: 9 }]);
  });

  it("turns an HTML-only email into plain words without its styles or scripts", () => {
    const raw = ["From: a@b.com", "Content-Type: text/html", "", "<html><head><style>p{}</style></head><body><p>One &amp; two</p><script>alert(1)</script><br>Three</body></html>"].join("\n");
    expect(parseMail(bytes(raw)).text).toBe("One & two\n\nThree");
  });

  it("reads bare and angled addresses, and leaves out what is not an address", () => {
    expect(addresses("a@b.com (Ann), <c@d.org>, nonsense")).toEqual([
      { name: "Ann", email: "a@b.com" },
      { name: null, email: "c@d.org" },
    ]);
    expect(decodeWords("plain words")).toBe("plain words");
  });
});

import { describe, expect, it } from "vitest";
import { hereWords, membersFromStream, othersHere, writingWords, type ItemViewers, heldBy, holderWords, joinedKey, workspaceToWelcome, inviterWords, answeredWords, asksYouFirst, firstReaderLabel, firstReaderWords, initialOf, isLastOwner, namesInWords, isShared, lastHereWords, looksLikeEmail, personTone, PERSON_TONES, showsMembers, type Members, addAgentRefusal, invitationEnded, type Me } from "../src/people";

const member = (personId: string, role: "owner" | "member") => ({
  personId,
  email: `${personId}@example.com`,
  name: personId,
  role,
  since: 0,
  lastSeenAt: null,
  invitedBy: null,
});

const people = (members: Members["members"], invitations: Members["invitations"] = []): Members => ({
  members,
  invitations,
  you: { personId: "sara", role: "owner" },
});

describe("people in a workspace", () => {
  it("shows nothing new in a workspace of one person", () => {
    const one = people([member("sara", "owner")]);
    expect(isShared(one)).toBe(false);
    expect(showsMembers(one, null)).toBe(false);
    expect(isShared(undefined)).toBe(false);
  });

  it("counts a waiting invitation as a second person", () => {
    const invited = people([member("sara", "owner")], [{ id: "inv1", email: "lina@example.com", role: "member", invitedBy: "sara", createdAt: 0 }]);
    expect(isShared(invited)).toBe(true);
  });

  it("shows the Members tab where several people can sign in, even before the first invitation", () => {
    const one = people([member("sara", "owner")]);
    const me = { personId: "sara", email: null, name: "Sara", ownsThisCatervas: false, workspaces: [], severalPeople: true };
    expect(showsMembers(one, me)).toBe(true);
  });

  it("knows the last Owner", () => {
    const two = people([member("sara", "owner"), { ...member("omar", "member"), invitedBy: "sara" }]);
    expect(isLastOwner(two, "sara")).toBe(true);
    expect(isLastOwner(two, "omar")).toBe(false);
    const both = people([member("sara", "owner"), member("omar", "owner")]);
    expect(isLastOwner(both, "sara")).toBe(false);
  });

  it("draws a person's initial from their name or email address", () => {
    expect(initialOf("omar Saleh")).toBe("O");
    expect(initialOf("  lina@example.com")).toBe("L");
    expect(initialOf("  ")).toBe("?");
    expect(initialOf("Élodie")).toBe("É");
  });

  it("gives the same person the same colour every time", () => {
    expect(personTone("p_1")).toBe(personTone("p_1"));
    expect(PERSON_TONES).toContain(personTone("anyone"));
  });

  it("says when someone was last here in words", () => {
    const now = Date.UTC(2026, 10, 20, 12);
    expect(lastHereWords(null, now)).toBe("Not yet");
    expect(lastHereWords(now - 30_000, now)).toBe("Now");
    expect(lastHereWords(now - 12 * 60_000, now)).toBe("12 minutes ago");
    expect(lastHereWords(now - 60 * 60_000, now)).toBe("An hour ago");
    expect(lastHereWords(now - 26 * 60 * 60_000, now)).toBe("Yesterday");
  });

  it("checks an email address roughly before sending it", () => {
    expect(looksLikeEmail("omar@example.com")).toBe(true);
    expect(looksLikeEmail("omar")).toBe(false);
    expect(looksLikeEmail("omar@example")).toBe(false);
  });
});

describe("approvals with a first reader", () => {
  const omar = { kind: "person" as const, personId: "omar", name: "Omar" };
  const owners = { kind: "owners" as const, people: [{ personId: "sara", name: "Sara" }, { personId: "lina", name: "Lina" }] };

  it("knows whom a request is put to first", () => {
    expect(asksYouFirst(omar, "omar")).toBe(true);
    expect(asksYouFirst(omar, "sara")).toBe(false);
    expect(asksYouFirst(owners, "sara")).toBe(true);
    expect(asksYouFirst(owners, "omar")).toBe(false);
    expect(asksYouFirst(undefined, "sara")).toBe(false);
  });

  it("says who is asked first and why", () => {
    expect(firstReaderWords(omar, "omar", "Launch team")).toBe("Asking you first, because your message led to this. Anyone in Launch team may answer.");
    expect(firstReaderWords(omar, "sara", "Launch team")).toBe("Asking Omar first, because their message led to this. Anyone in Launch team may answer.");
    expect(firstReaderWords(owners, "sara", "Launch team")).toBe(
      "Asking the Owners first (you and Lina), because no one's message led to this. Anyone in Launch team may answer.",
    );
  });

  it("labels a request in the Inbox", () => {
    expect(firstReaderLabel(omar, "omar")).toBe("Waiting for you");
    expect(firstReaderLabel(omar, "sara")).toBe("Omar is asked first");
    expect(firstReaderLabel(owners, "lina")).toBe("Waiting for an Owner");
    expect(firstReaderLabel(owners, "omar")).toBe("The Owners are asked first");
  });

  it("keeps the name of whoever answered", () => {
    expect(answeredWords(true, { personId: "sara", name: "Sara" }, "omar")).toBe("Allowed by Sara");
    expect(answeredWords(false, { personId: "sara", name: "Sara" }, "omar")).toBe("Refused by Sara");
    expect(answeredWords(true, { personId: "omar", name: "Omar" }, "omar")).toBe("You allowed");
    expect(answeredWords(false, undefined, "omar")).toBe("You refused");
  });

  it("writes lists of names in words", () => {
    expect(namesInWords(["Sara"])).toBe("Sara");
    expect(namesInWords(["Sara", "Omar"])).toBe("Sara and Omar");
    expect(namesInWords(["Sara", "Omar", "Lina"])).toBe("Sara, Omar and Lina");
  });
});

describe("the notice on joining", () => {
  const two = people([member("sara", "owner"), { ...member("omar", "member"), invitedBy: "sara" }]);
  const one = people([member("sara", "owner")]);
  const omar = { personId: "omar", email: "omar@example.com", name: "Omar", ownsThisCatervas: false, workspaces: [] };
  const groups = [{ id: "solo" }, { id: "launch" }];

  it("welcomes a person to the first shared workspace they have not read it for", () => {
    expect(workspaceToWelcome(groups, { solo: one, launch: two }, omar, () => false)).toEqual({ id: "launch" });
    expect(workspaceToWelcome(groups, { solo: one, launch: two }, omar, (key) => key === joinedKey("omar", "launch"))).toBeNull();
  });

  it("never shows it to the owner of a Catervas on their own machine, or before knowing who is here", () => {
    expect(workspaceToWelcome(groups, { launch: two }, { ...omar, ownsThisCatervas: true }, () => false)).toBeNull();
    expect(workspaceToWelcome(groups, { launch: two }, null, () => false)).toBeNull();
  });

  it("names the person who sent the invitation, not the first other Owner", () => {
    const three = people([member("lina", "owner"), member("sara", "owner"), { ...member("omar", "member"), invitedBy: "sara" }]);
    expect(inviterWords(three, "omar")).toBe("sara");
    expect(workspaceToWelcome(groups, { launch: three }, omar, () => false)).toEqual({ id: "launch" });
  });

  it("never shows it to whoever made the workspace, or to someone nobody added", () => {
    const sara = { ...omar, personId: "sara", email: "sara@example.com", name: "Sara" };
    expect(inviterWords(two, "sara")).toBeNull();
    expect(workspaceToWelcome(groups, { launch: two }, sara, () => false)).toBeNull();
    const before = people([member("sara", "owner"), member("omar", "member")]);
    expect(workspaceToWelcome(groups, { launch: before }, omar, () => false)).toBeNull();
  });

  it("says an Owner added them when the inviter has since left", () => {
    const left = people([member("lina", "owner"), { ...member("omar", "member"), invitedBy: "sara" }]);
    expect(inviterWords(left, "omar")).toBe("An Owner");
    expect(workspaceToWelcome(groups, { launch: left }, omar, () => false)).toEqual({ id: "launch" });
  });
});

describe("cards given to named people", () => {
  const omarCard = { kind: "person" as const, id: "omar", name: "Omar Saleh" };
  const agentCard = { kind: "agent" as const, id: "agt", name: "Builder" };
  const owners = { kind: "owner" as const };
  const omar = { personId: "omar", role: "member" as const };
  const sara = { personId: "sara", role: "owner" as const };

  it("filters the board by whom a card is given to", () => {
    expect(heldBy(omarCard, "everyone", omar)).toBe(true);
    expect(heldBy(omarCard, "me", omar)).toBe(true);
    expect(heldBy(omarCard, "me", sara)).toBe(false);
    expect(heldBy(owners, "me", sara)).toBe(true);
    expect(heldBy(owners, "me", omar)).toBe(false);
    expect(heldBy(agentCard, "agents", sara)).toBe(true);
    expect(heldBy(null, "agents", sara)).toBe(false);
    expect(heldBy(omarCard, { personId: "omar" }, sara)).toBe(true);
    expect(heldBy(agentCard, { personId: "omar" }, sara)).toBe(false);
  });

  it("says who holds a card", () => {
    expect(holderWords(null, "sara")).toBe("Nobody");
    expect(holderWords(owners, "sara")).toBe("The Owners");
    expect(holderWords(omarCard, "omar")).toBe("You");
    expect(holderWords(omarCard, "sara")).toBe("Omar Saleh");
  });
});

describe("who else has a page open", () => {
  const viewers = (people: string[], writing: string[] = [], agents: string[] = []): ItemViewers => ({
    itemId: "page1",
    people: people.map((name, at) => ({ personId: name, name, writing: writing.includes(name), since: at })),
    agents: agents.map((name) => ({ name, at: 0 })),
  });

  it("never tells the reader about themselves", () => {
    expect(othersHere(viewers(["sara"]), "sara")).toBeNull();
    expect(othersHere(undefined, "sara")).toBeNull();
    expect(othersHere(viewers(["sara", "omar"]), "sara")?.people.map((person) => person.name)).toEqual(["omar"]);
    expect(othersHere(viewers(["sara"], [], ["Researcher"]), "sara")?.agents).toHaveLength(1);
  });

  it("names who is here, and counts the rest past three", () => {
    expect(hereWords(viewers(["Omar"]))).toBe("Omar is here");
    expect(hereWords(viewers(["Omar"], [], ["Researcher"]))).toBe("Omar and Researcher are here");
    expect(hereWords(viewers(["Omar", "Lina"], [], ["Researcher"]))).toBe("Omar, Lina and Researcher are here");
    expect(hereWords(viewers(["Omar", "Lina", "Ali"], [], ["Researcher"]))).toBe("Omar, Lina and 2 more are here");
  });

  it("warns only while another person is writing", () => {
    expect(writingWords(viewers(["Omar"]), "page")).toBeNull();
    expect(writingWords(null, "page")).toBeNull();
    expect(writingWords(viewers(["Omar", "Lina"], ["Omar"]), "page")).toMatch(/^Omar is writing in this page too\./);
    expect(writingWords(viewers(["Omar", "Lina"], ["Omar", "Lina"]), "spreadsheet")).toMatch(/^Omar and Lina are writing in this spreadsheet too\./);
  });

  it("keeps the reader's place when a workspace's people arrive by the live stream", () => {
    const me = { personId: "omar", email: null, name: "Omar", ownsThisCatervas: false, workspaces: [] };
    const sent = { members: [member("sara", "owner"), member("omar", "owner")], invitations: [] };
    expect(membersFromStream(sent, undefined, me)?.you).toEqual({ personId: "omar", role: "owner" });
    expect(membersFromStream({ members: [member("sara", "owner")], invitations: [] }, undefined, me)?.you.role).toBeNull();
    expect(membersFromStream(sent, undefined, null)).toBeNull();
    expect(membersFromStream(sent, people([]), null)?.you.personId).toBe("sara");
  });
});

describe("who may add an agent to a workspace", () => {
  const members = (role: "owner" | "member") =>
    ({ members: [], invitations: [], you: { personId: "p1", role } }) as unknown as Parameters<typeof addAgentRefusal>[0];
  it("lets an Owner add one, and says nothing while the workspace's people are not read", () => {
    expect(addAgentRefusal(members("owner"), "Staging trial")).toBeNull();
    expect(addAgentRefusal(undefined, "Staging trial")).toBeNull();
  });
  it("tells a Member in a plain sentence that only an Owner can, and what to do", () => {
    expect(addAgentRefusal(members("member"), "Staging trial")).toBe(
      "Only an Owner of Staging trial can add agents to it. Ask an Owner to add the agent, or to make you an Owner.",
    );
  });
});

describe("an invitation's end", () => {
  it("says an invitation has ended once its end has come, and never for one with no end", () => {
    expect(invitationEnded({ expiresAt: 1000 }, 999)).toBe(false);
    expect(invitationEnded({ expiresAt: 1000 }, 1000)).toBe(true);
    expect(invitationEnded({}, Number.MAX_SAFE_INTEGER)).toBe(false);
  });
});


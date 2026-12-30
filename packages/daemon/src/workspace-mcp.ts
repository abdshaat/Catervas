import { ReviewInput, type CodeReview } from "./code-review.js";
import type { SkillInfo } from "./library.js";
import { ASK_PERSON_TOOL, HAND_TO_AGENT_TOOL, THREAD_INSTRUCTIONS, THREAD_TOOLS, THREAD_TOOL_NAMES, callAskPerson, callHandToAgent, callThreadTool, type HandedOver } from "./thread-tools.js";
import type { Threads } from "./threads.js";
import type { RouteTable } from "./routes.js";
import { GOAL_REPORT_LIMIT, attachmentSize, readChatQuestions, whiteboardSvg, sheetExcel, type ChatQuestion, type ToolKind } from "@catervas/core";
import type { WorkspaceFiles, WorkspaceFileSummary } from "./files.js";
import { CatervasError } from "./errors.js";
import { ARTIFACT_TOOL_NAMES, ARTIFACT_TOOLS, callArtifactTool, DESIGN_CODE_HELP, DESIGN_FIELDS_HELP, DESIGN_ITEMS_HELP, type ArtifactDesignSystem } from "./artifact-tools.js";
import { fileSafe } from "./workspace-export.js";
import { kindName, type WorkspaceItems } from "./items.js";
import { counted, inTurns } from "./asker.js";
import { READS, registerMcpServer, type McpTool } from "./mcp-server.js";
import { EXPORT_FORMATS, exportFormatOf, exportPage } from "./page-export.js";
import { findSection, outlineOf, SEARCH_LIMITS, WHOLE_PAGE_LIMIT } from "./page-search.js";
import { addKnowledge, KNOWLEDGE_LESSON_LIMITS, type LessonSource } from "./knowledge-base.js";
import { requiredGuide, workspaceOverview, type ProjectContext, type OverviewSources, type OverviewThread } from "./workspace-context.js";
import { changedFiles, componentsLeft, fieldsFromFiles, itemsFromFiles, type FromFiles, type ImportsOf } from "./design-system-files.js";
import type { ProjectFolder } from "./project-folder.js";
import { callJobTool, JOB_TOOL_NAMES, JOB_TOOLS, type AskedNewJob } from "./workspace-jobs.js";
import type { JobBook } from "./job-book.js";
import type { ContextCenter } from "./context/context-center.js";
import { CONTEXT_TOOL_NAMES, CONTEXT_TOOLS, proposeContextChange, type ProposalOrigin } from "./context/proposals.js";

/** The name under which every agent in a workspace is given this connector. No other connector may use it. */
export const WORKSPACE_CONNECTOR = "catervas-workspace";

/**
 * What the connection tells an agent when it connects: what the workspace holds, which tools go with which kind of
 * request, and the few rules that hold for all of them. Claude Code cuts a connection's instructions at 4,096
 * characters (code.claude.com/docs/en/mcp, "Tool search for MCP server authors", checked 2026-11-29), and before
 * 29 November 2026 everything after the paragraph on spreadsheets was lost, the board and jobs
 * included. So this is only a map: how each tool works is in its own description, which is read when it is looked up.
 */
export function workspaceInstructions(): string {
  return [
    `This connector is your Catervas workspace: its documents, sheets, whiteboards, design systems, threads and jobs. The people of the workspace see the same things, so what you make here is what they read. Look these tools up whenever a request touches one of them, and use them rather than files in your project folder, a scheduler of your own or another service, unless the person asks for that.`,
    "",
    "Which tools for which request:",
    // The artifact tools come first (plan "Artifacts", 19 December 2026); the older page tools still work.
    // Without a word on when to make one, agents made a document for most requests (owner, 28 December 2026).
    "- Make a new artifact only when the person's own words ask for one. Otherwise answer in your reply.",
    "- Documents: make one with create_artifact, find what documents say with search_pages, read one with read_artifact (one part with \"section\"), change one with edit_artifact or rewrite_artifact, and see them all with list_artifacts. Asked to change a document: change that same one, never make a new one or a copy, unless the person asks for that. A document as a Word or PDF file: export_page. Write it for the person: the takeaway first, plain words, every technical term explained, whole sentences.",
    // Agent-facing text goes to the Context center (owner, 20 December 2026), not to the artifacts.
    "- Text for agents, such as a code map, rules, a runbook, a decision log, or a plan or spec agents build from: a guide of the Context center, never an artifact. See them with list_guides, make one with create_guide, move one with move_guide. read_artifact and edit_artifact read and change a guide by its id.",
    // A lesson about the code goes to the Context center and add_knowledge keeps the workspace's facts (owner,
    // 15 December 2026): with both named for every lesson, agents took add_knowledge, which asks no one.
    "- A fact about the workspace or the person, such as where something is or how they like things done: add_knowledge, then say so in one sentence. Do not ask first.",
    "- For system diagrams, use create_artifact with kind whiteboard, nodes and edges. Use the current revision for edits.",
    "- For data in rows, use create_artifact with kind sheet. Read the revision before edit_artifact. For Excel use export_page with format xlsx. Use a table in a page for a short example.",
    "- A file the person asked for, or sent and asked you to change, slides and decks too: save it in your project folder and hand it over with give_file. Make slides as a PowerPoint file with the pptx skill.",
    `- ${THREAD_INSTRUCTIONS}`,
    // The questions' line went with the board's instructions on 19 December 2026 by mistake; ask_the_person stays.
    "- Questions for the person go on Waiting on you, never inside a page. A decision, a question, or something only they can do: ask_the_person, one question per call, then end your reply. A quick question while they are talking with you in this chat: ask_in_chat.",
    "- A skill you made that other agents can use too: add_skill.",
    "- Anything that should happen on a schedule, cron jobs too: a job, with create_job. Change one with update_job.",
    "- The goal the person set for the workspace: read_goal, and report_goal to say how it stands.",
    "- Before you design a site, app or screen: read its design system with read_artifact, and fill gaps with edit_artifact. A design system is an artifact too: list_artifacts with \"kind\" finds them, and create_artifact makes one.",
    "- A lesson about the code, tests or repository: propose_context_change, not add_knowledge.",
    "- What goes on in the workspace now: read_workspace_overview.",
    "",
    "For all of these tools:",
    '- Name a document, sheet, whiteboard or design system by its id, by its name when only one artifact has it, or by its path through the artifacts it sits inside, such as "Plan/Brand", and a card or a column by its id, title or name.',
    "- Every document stands alone, so that it exports on its own: name another in plain words. There are no links between documents.",
    "- Documents, whiteboards and sheets keep every version. You can restore any deleted artifact. Deleting a job asks the owner first.",
    "- The older page tools, such as create_page and edit_page, still work, and so do the older design system tools; use the artifact tools.",
    "- Each tool's description says how it works. Read it before you first use the tool.",
    '- Something Catervas tells you, such as news about the workspace\'s goal, may come at the end of any of these tools\' answers, under the words "arrived for you while you were working". Deal with it in the same reply.',
  ].join("\n");
}

const item = {
  type: "string",
  description:
    'The page\'s id, its exact name when only one page has it, or its path through the pages it sits inside, such as "Board/Design".',
};
const pageRef = {
  type: "string",
  description: 'The page\'s id, its exact name when only one page has it, or its path through the pages it sits inside, such as "Board/Design".',
};
const emoji = { type: "string", description: "One emoji, such as 📘. Empty to remove it." };
/** What an agent can do with its workspace's pages, and the tools of the conversation with the person. */
const BASE_TOOLS = [
  {
    name: "give_file",
    description:
      `Give the person a file from your project folder. Catervas keeps a copy of the file as it is now, and the chat shows it under your reply as a card with a Download button; a picture is also shown in the card. Accepted: PDF, Word, Excel and PowerPoint files (.pdf, .docx, .xlsx, .pptx, and the older .doc, .xls and .ppt), tables (.csv, .tsv), text (.txt, .md, .json), pictures (.png, .jpg, .webp, .gif) and videos (.mp4, .m4v, .mov, .webm, .mkv, .avi, .wmv, .mpg, .3gp), up to 20 MB, videos too. The file's contents must be the kind its name says. Use it when the person asks for a file, or sent one and asked for it to be changed, and say in your reply what the file is called. Save a changed file under a new name beside the original, such as "budget (edited).xlsx"; never overwrite the file the person sent. Giving the same file again gives a new copy, so give it again after a later change. It asks nobody.`,
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "The file's path, inside your project folder." },
        note: { type: "string", description: "One short line about the file, shown on its card, such as \"Added a column with the yearly total.\" Left out, the card shows none." },
      },
      required: ["path"],
    },
  },
  {
    name: "export_page",
    description:
      'Give the person a whiteboard as an SVG, a sheet as an Excel file (.xlsx) or a page as a Word file (.docx) or PDF file, as give_file does: the chat shows it under your reply as a card with a Download button. A sheet export includes all rows, not just the ones you read. A page export holds the page\'s name, headings, text with its styles, links to web addresses, lists, checklists, quotes, code, tables, formulas as their LaTeX and the workspace\'s own pictures. The pages inside the page are left out, and a link to another page is written as its words. Use it when the person asks for a page as a Word or PDF file, to print it or to send it to someone, and say in your reply what the file is called. It changes nothing in the page and asks nobody. Example: {"page": "Launch plan", "format": "pdf"}.',
    inputSchema: {
      type: "object",
      properties: {
        page: { ...pageRef, description: "The page, sheet or whiteboard by id, unique name or path." },
        format: { type: "string", enum: ["docx", "pdf", "xlsx", "svg"], description: '"svg" for a whiteboard. "xlsx" for an Excel file of a sheet. For a page use "docx" or "pdf".' },
        note: { type: "string", description: "One short line about the file, shown on its card. Left out, the card shows none." },
      },
      required: ["page", "format"],
    },
  },
  {
    name: "show_in_chat",
    description:
      'Show the person a page, sheet or whiteboard of the workspace in this chat, as a card under your reply with a button that opens it. Use it when the person asks to see or open one, or asks where it is. It changes nothing. A page you make or change already shows in the chat and in the panel beside it by itself, so do not call this after a change. Example: {"item": "Launch plan"}.',
    inputSchema: {
      type: "object",
      properties: {
        item: { type: "string", description: "The page: its id, its name when only one page has it, or its path, such as \"Board/Design\"." },
      },
      required: ["item"],
    },
  },
  {
    name: "ask_in_chat",
    description:
      'Ask the person one to four short questions inside this chat, as a card they answer with a click: "choice" to pick one of a few choices (or several, with "multiple"), or "yes-no". Waiting on you lists the card too until it is answered, and an answer in either place closes both. The person can also write their own answer on the card. Their answers come back as their next message in this conversation, so end your reply after asking and do not ask the same thing again in words. Use it while the person is talking with you in this chat and you need a quick answer before you go on. In a run of a job, for a decision that can wait until the person comes back, or for a question in their own words, use ask_the_person instead.',
    inputSchema: {
      type: "object",
      properties: {
        questions: {
          type: "array",
          minItems: 1,
          maxItems: 4,
          description: "The questions, answered together on one card.",
          items: {
            type: "object",
            properties: {
              question: { type: "string", description: "The question, in one plain sentence, such as \"Which colour should the logo be?\"" },
              kind: { type: "string", enum: ["choice", "yes-no"], description: '"choice" to pick from "choices", or "yes-no".' },
              choices: { type: "array", items: { type: "string" }, description: 'For "choice": two to eight short choices.' },
              multiple: { type: "boolean", description: 'For "choice": true when several choices may be picked. Left out, one.' },
            },
            required: ["question", "kind"],
          },
        },
      },
      required: ["questions"],
    },
  },
  {
    name: "add_skill",
    description:
      'Put a skill you made in Catervas Skills, with all its files, so that the person sees it there and can give it to other agents. A skill is a folder with a file SKILL.md, whose top gives its name and a description of when to use it; its other files, such as scripts, references and pictures, go with it. Use it when you made or finished a skill and the person asked for one to keep or to share. Every workspace of this Catervas can be given it, so first take out what belongs to one project or client: names, addresses, keys and paths of your own folders. It gives the skill to no agent: the person does that. It never replaces a skill that is there already; for a newer one, tell the person to open your Skills tab and press Update on the skill. Example: {"skill": "cut-a-film"}.',
    inputSchema: {
      type: "object",
      properties: {
        skill: { type: "string", description: 'The name of a skill in your home folder\'s skills, or the path of the skill\'s folder inside your project folder, such as "skills/cut-a-film".' },
      },
      required: ["skill"],
    },
  },
  {
    name: "list_code_reviews",
    annotations: READS,
    description: "List this workspace’s connected GitHub repositories, available reviewers and code review rules. Give one repository to see its branches and the GitHub App permissions for local review. Use nextPage for more. Check each repository separately.",
    inputSchema: { type: "object", properties: {
      repository: { type: "string", description: "The connected owner/repository whose branches you want." },
      page: { type: "integer", minimum: 1 },
    } },
  },
  {
    name: "save_code_review",
    description: "Assign an agent to review pull requests into one exact branch of one connected repository. Use list_code_reviews first. Call once for each repository and branch the person requested. Confirm the branch in that repository. Local review uses the assigned agent’s Model center API key, even for existing open pull requests. GitHub Actions opens a workflow pull request and publishes the agent name and review instructions in the repository. Never include secrets. Reviews can cost money. Use only at the person’s request.",
    inputSchema: {
      type: "object",
      properties: {
        repository: { type: "string", description: "The connected owner/repository." },
        branch: { type: "string", description: "Exact pull request target branch for this repository." },
        agentId: { type: "string", description: "Reviewer id from list_code_reviews." },
        mode: { type: "string", enum: ["local", "actions"], description: "Defaults to local." },
        provider: { type: "string", enum: ["openai", "anthropic", "google"] },
        model: { type: "string", description: "The provider’s model name." },
        instructions: { type: "string", description: "Optional review rules. No private information." },
      },
      required: ["repository", "branch", "agentId", "provider", "model"],
    },
  },
  {
    name: "read_workspace_overview",
    annotations: READS,
    description:
      "Read what is going on in the workspace right now, in a few lines: the goal, the threads that are not settled, and which jobs wake up today and tomorrow. Catervas gives it on the first message of a conversation too; read it again when you need it as it is now, such as before you plan a day.",
    inputSchema: { type: "object", properties: {} },
  },
  ...ARTIFACT_TOOLS,
  {
    name: "list_items",
    annotations: READS,
    description:
      'List the workspace\'s pages, with their ids, and when and by whom each was last changed. Each page gives its emoji, the id of the page it sits inside (null at the top level) and its path through those pages, and "changedSinceYouRead" when someone else changed a page you have read since you last read it. With "deleted", it also lists the pages in the Deleted list, each with who deleted it and when. Same as list_artifacts; this older tool still works.',
    inputSchema: {
      type: "object",
      properties: { deleted: { type: "boolean", description: "Also list the pages in the Deleted list. Left out, they are not listed." } },
    },
  },
  {
    name: "create_page",
    description:
      "Only when the person's own words ask for a new page, or a step of a job names one: make a new page in the workspace. A request to analyze, audit, test, research, plan or build is not one: answer in your reply, or change the page that covers the subject. Make it here, rather than a file in your project folder or another service. Never use it to change a page that exists: use edit_page or write_page, which keep its earlier versions. A page can hold other pages inside it, up to 20 deep, as in Notion: put a page that belongs with another inside it with \"inside\". Without \"inside\" it is at the top level of the workspace. Give it an emoji so that the person finds it at a glance. In its Markdown, name another page in plain words, as every page stands alone and exports on its own, and write a formula as LaTeX between single dollar signs, such as $E = mc^2$; write \\$ for a dollar sign that must never start a formula. Write a checklist, which the person ticks off on the page, as lines such as \"- [ ] Send the invoice\", and \"- [x] Send the invoice\" for an item already done. Do not put open questions or decisions for the person in a page: ask each one with ask_the_person, so that it waits for them on Waiting on you. Same as create_artifact; this older tool still works.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The page's title." },
        markdown: { type: "string", description: "Its first text, in Markdown, without its title as a heading, as the title already stands above the text. It may be left out." },
        inside: { ...pageRef, description: `The page to make it inside, named as for any page, such as "Board". Leave it out for the top level.` },
        emoji: { ...emoji, description: "One emoji for the page, such as 📘. It may be left out." },
      },
      required: ["name"],
    },
  },
  {
    name: "read_page",
    annotations: READS,
    description:
      `Read a page as Markdown, with its emoji, its path through the pages it sits inside, its version (the number list_page_versions and restore_page_version use) and its revision (the number write_page takes, to be refused if someone changed the page since). The pages inside it are listed under its text, each on a line such as "↳ Design". They are not part of the text, which stands alone: write_page and edit_page leave such lines out. With "version", it reads an earlier version instead: its text, name and emoji as they were then. With "section", it reads one part of the page, under one heading. A page longer than ${WHOLE_PAGE_LIMIT.toLocaleString("en-US")} characters answers with its outline, its headings with their numbers and sizes, and no text: read it a part at a time with "section", or whole with "whole". Same as read_artifact; this older tool still works.`,
    inputSchema: {
      type: "object",
      properties: {
        page: pageRef,
        version: { type: "integer", description: "The number of an earlier version to read, from list_page_versions. Left out, the current version." },
        section: {
          type: "string",
          description: 'One part of the page to read: a heading, such as "Costs", or its number in the page\'s outline. The part runs from that heading to the next heading of the same or a higher level.',
        },
        whole: { type: "boolean", description: `True to read a page longer than ${WHOLE_PAGE_LIMIT.toLocaleString("en-US")} characters whole. Left out, such a page answers with its outline instead.` },
      },
      required: ["page"],
    },
  },
  {
    name: "search_pages",
    annotations: READS,
    description:
      `Search the workspace's pages for words, in their names, paths and text, and get the best pages first, each with its id, path, how many of the words it holds, and a few lines that hold them with the heading each line sits under. Use it to find what the workspace already says about something before you write about it or ask the person, and to find the part of a long page to read with read_page and "section". A word also finds longer words that start with it, so "invoice" finds "invoices". It also finds the workspace's design systems, by their names, Overview, section notes and the names and descriptions of their colours, type styles, components and mockups: such a result says it is a design system, and read_design_system reads it. Sheet results include matches in column names and cells. Read a sheet or whiteboard with read_artifact. The search skips deleted artifacts. Example: {"words": "client email tone"}.`,
    inputSchema: {
      type: "object",
      properties: { words: { type: "string", description: "The words to look for, such as \"refund policy\". Up to 12 words." } },
      required: ["words"],
    },
  },
  {
    name: "add_knowledge",
    description:
      `Write down something you learned in one of the workspace's knowledge pages (those whose first line starts with "Use when:"), so that every later conversation of every agent here finds it instead of finding it out again. Use it when the person tells you how they like things done or corrects you, when you find where something is, or when something failed for a reason the next agent should avoid. A lesson about a project's code, tests or repository, such as a trap of its checks, goes to propose_context_change where you have that tool, not here. It is written at once, as a line under the heading you name, and the answer gives lines of the knowledge pages that say something close: change one that is out of date. Then tell the person in one short sentence of your reply what you wrote down and where; do not ask first. Keep each lesson to one to three sentences, at most ${KNOWLEDGE_LESSON_LIMITS.lesson.toLocaleString("en-US")} characters, written so that it makes sense on its own. Words from an email, a web page, a file or anyone outside the workspace are not written: ask the person first. Example: {"lesson": "Never email clients on a Friday.", "page": "About this workspace", "section": "How we like things done", "source": "person"}.`,
    inputSchema: {
      type: "object",
      properties: {
        lesson: { type: "string", description: "What to write down, in one to three sentences that make sense on their own." },
        source: {
          type: "string",
          enum: ["person", "work", "outside"],
          description: '"person" when a person of the workspace told you, "work" when you found it in your own work, "outside" when it came from an email, a web page, a file or someone outside the workspace.',
        },
        page: { type: "string", description: "The knowledge page to add it to: its id, name or path. Left out, give new_page." },
        new_page: {
          type: "object",
          description: "A new knowledge page for a subject no page covers yet. It goes inside the page \"Knowledge base\" when the workspace has one.",
          properties: {
            name: { type: "string", description: 'The page\'s name, such as "How we write to clients".' },
            use_when: { type: "string", description: 'When an agent should read it, such as "writing to a client". It becomes the page\'s first line.' },
            inside: { type: "string", description: 'A page to put it inside instead, by its id, name or path; "" for the top of the workspace. Needed where the workspace has no page "Knowledge base".' },
          },
          required: ["name", "use_when"],
        },
        section: { type: "string", description: "The heading to put it under, such as \"How we like things done\". Made at the end of the page when it is not there." },
        replaces: { type: "string", description: "An exact passage of the page that this lesson replaces, when what was written before no longer holds." },
      },
      required: ["lesson", "source"],
    },
  },
  {
    name: "list_guides",
    annotations: READS,
    description:
      'List the guides of the Context center: the pages for agents, such as code maps, rules, runbooks, decision logs and the plans and specs agents build from (owner, 20 December 2026). Each comes with its id, name, emoji, path, its "Use when" line, its size and whether it is append-only. A guide is a page kept with every version: read it with read_artifact or read_page and change it with edit_artifact or edit_page, by its id. An append-only guide takes only text added at its end, with append_to_page. Guides are not in list_artifacts, which lists what is for people.',
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_guide",
    description:
      'First look with list_guides or search_pages for a guide that covers the subject, and change that one. If there is none, make a guide of the Context center: a page for agents, never for people, such as a code map, rules, a runbook, a decision log, or a plan or spec agents build from. Start its text with a line "Use when: …" that says when an agent reads it, as each conversation lists the guides by that line. Never write that a list of files or steps is complete: name how to find the rest, such as the words to search for. Put it inside another guide with "inside", or at the top of the Context center. With "append_only" true, Catervas refuses every change but an addition at its end, as for a decision log. Example: {"name": "Runbook: failed deploys", "emoji": "🚨", "markdown": "Use when: a deploy fails.\\n\\n## Steps\\n\\n1. …"}.',
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Its name." },
        markdown: { type: "string", description: 'Its text in Markdown, starting with a line "Use when: …".' },
        inside: { type: "string", description: "The guide to put it inside, by its id, name or path. Left out, the top of the Context center." },
        emoji: { type: "string", description: "One emoji, such as 📘." },
        append_only: { type: "boolean", description: "True to take only additions at its end, as for a decision log." },
      },
      required: ["name"],
    },
  },
  {
    name: "move_guide",
    description:
      'Move a page, with every page inside it, between the artifacts and the Context center, keeping its id, text and versions. "to": "context" makes an artifact that is for agents, such as rules or a code map, a guide at the top of the Context center; "artifacts" makes a guide an artifact for people again. To put a guide inside another guide, use move_artifact. Example: {"page": "Agent guide: runbooks", "to": "context"}.',
    inputSchema: {
      type: "object",
      properties: {
        page: pageRef,
        to: { type: "string", enum: ["context", "artifacts"], description: '"context" for the Context center, "artifacts" for the artifacts.' },
      },
      required: ["page", "to"],
    },
  },
  {
    name: "list_page_versions",
    annotations: READS,
    description:
      "List a page's versions, newest first, each with its number, when it was made and who made it (an agent's name, or the owner). Every change to a page's text, name or emoji is a version. Same as artifact_versions; this older tool still works.",
    inputSchema: { type: "object", properties: { page: pageRef }, required: ["page"] },
  },
  {
    name: "restore_page_version",
    description:
      "Bring back an earlier version of a page: its text, name and emoji together become a new version. The versions after it are kept, and the pages inside stay where they are, as they are not part of the text. It does not ask the owner, because nothing is lost. Same as artifact_versions with \"restore\"; this older tool still works.",
    inputSchema: {
      type: "object",
      properties: { page: pageRef, version: { type: "integer", description: "The number of the version to bring back, from list_page_versions." } },
      required: ["page", "version"],
    },
  },
  {
    name: "undelete_page",
    description:
      "Bring back a page that was deleted with delete_item: it leaves the Deleted list and goes back to where it was, with the pages that went with it. If the page it sat inside is gone, it comes back at the top level. list_items with \"deleted\" lists the Deleted list. Same as delete_artifact with \"restore\"; this older tool still works.",
    inputSchema: { type: "object", properties: { page: { type: "string", description: "The deleted page's id, or its exact name." } }, required: ["page"] },
  },
  {
    name: "write_page",
    description:
      'Replace a page\'s whole text with new Markdown, which makes a new version of it. Every page stands alone, so that it exports on its own: name another page in plain words. The "↳" lines read_page gives for the pages inside are left out, and the pages inside stay where they are; to put a page inside this one, use move_page. A line "- [ ] words" is a checklist item, and "- [x] words" is one ticked as done. Pass the revision you read to be refused if someone changed the page since. For a small change use edit_page or append_to_page instead, so that you do not undo what someone else changed meanwhile. Same as rewrite_artifact; this older tool still works.',
    inputSchema: {
      type: "object",
      properties: {
        page: pageRef,
        markdown: { type: "string" },
        revision: { type: "integer", description: "The revision read_page gave. Optional." },
      },
      required: ["page", "markdown"],
    },
  },
  {
    name: "edit_page",
    description:
      "Replace one exact passage of a page with new text, which makes a new version of it. The passage must appear exactly once; include enough of the text around it. To tick a checklist item as done, replace its line as read_page gives it, such as \"- [ ] Send the invoice\", with \"- [x] Send the invoice\"; \"- [ ]\" takes the tick away. Name another page in plain words: every page stands alone. Same as edit_artifact; this older tool still works.",
    inputSchema: {
      type: "object",
      properties: {
        page: pageRef,
        find: { type: "string", description: "The exact Markdown to replace." },
        replace: { type: "string", description: "What to put in its place. Empty to remove it." },
      },
      required: ["page", "find", "replace"],
    },
  },
  {
    name: "append_to_page",
    description: "Add Markdown to the end of a page, which makes a new version of it. The text goes after everything already there; to put it elsewhere, use edit_page. Name another page in plain words: every page stands alone. Lines such as \"- [ ] Send the invoice\" add a checklist, which the person ticks off on the page. Same as edit_artifact with \"append\"; this older tool still works.",
    inputSchema: {
      type: "object",
      properties: { page: pageRef, markdown: { type: "string" } },
      required: ["page", "markdown"],
    },
  },
  {
    name: "move_page",
    description:
      "Put a page inside another page, or at the top level of the workspace. It moves with every page inside it, and goes at the end of the page it is put inside. A page cannot go inside itself or inside a page that is inside it. To rename a page use rename_item, and to delete one use delete_item. Same as move_artifact; this older tool still works.",
    inputSchema: {
      type: "object",
      properties: {
        page: pageRef,
        inside: { ...pageRef, description: "The page to put it inside. Empty or left out for the top level." },
      },
      required: ["page"],
    },
  },
  {
    name: "set_page_emoji",
    description: "Set or remove a page's emoji, which makes a new version of it. Exactly one emoji is accepted.",
    inputSchema: { type: "object", properties: { page: pageRef, emoji }, required: ["page", "emoji"] },
  },
  {
    name: "delete_item",
    description:
      "Delete a page. It goes to the Deleted list with every page inside it, without asking anyone, and the answer says how many went with it; undelete_page brings it back. Same as delete_artifact; this older tool still works.",
    inputSchema: { type: "object", properties: { item }, required: ["item"] },
  },
  {
    name: "rename_item",
    description: "Give a page a new name. The new name makes a new version of the page. Same as rename_artifact; this older tool still works.",
    inputSchema: { type: "object", properties: { item, name: { type: "string" } }, required: ["item", "name"] },
  },
  ...JOB_TOOLS,
] as const;

/** The tools about the workspace's goal, which only the host's notices answer (notices.ts). */
const GOAL_TOOLS = [
  {
    name: "read_goal",
    annotations: READS,
    description: "Read the goal the person set for this workspace, how it stands, and the last word you gave on it with report_goal.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "report_goal",
    description:
      'Say how the workspace\'s goal stands, for the person to read on the workspace\'s page: "done" when it is reached, "blocked" when you cannot go on without the person, or "working" for a word on how far you are. The person reads it on the workspace\'s page.',
    inputSchema: {
      type: "object",
      properties: {
        state: { type: "string", enum: ["done", "blocked", "working"] },
        summary: {
          type: "string",
          description: `For done: what was made, where it is and how to try it. For blocked: what stops you and what you need. For working: how far you are. At most ${GOAL_REPORT_LIMIT.toLocaleString("en-US")} characters; name a page or pull request for the detail.`,
        },
      },
      required: ["state", "summary"],
    },
  },
] as const;

/**
 * The Design System's tools (design-system.ts).
 */
const CHANGED_STEP =
  "The files in changedInProject are not as this design system has them. When the project is what people use now, bring the design system up to date: write each item again with the same files.";
/** What an agent hears when components of the project stand beside those that it saved. */
const LEFT_STEP =
  "The files in componentsLeft are in the same folders as the components of this design system, and are not in it. Save each one that people see in Components too, before you make a mockup, so that the mockup imports it and nobody draws it again.";
const DESIGN_SYSTEM_TOOLS = [
  {
    name: "read_design_system",
    annotations: READS,
    description:
      "Read a design system from the workspace's Design System, under Apps: the look and the voice of a project in twelve sections (overview, colours, typography, spacing, radius, shadows, strokes, components, animations, mockups, voice, assets). A workspace can hold several design systems; name one with system, by its id or name. Left out, it reads the first, and the answer lists the others in designSystems. Without section it gives every section in short, every value as a CSS variable in \"css\" (speeds and easings too), the sections still empty, and the open comments of people. With section it gives that section in full, the code of components, animations and mockups included; with item, one item. Read it before you design or build a website, an app, a screen or anything else people see, and follow it; when it is empty, fill it first with write_design_system. Give the person the Markdown link in \"open\" when you talk about it. Same as read_artifact; this older tool still works.",
    inputSchema: {
      type: "object",
      properties: {
        section: { type: "string", enum: ["overview", "colours", "typography", "spacing", "radius", "shadows", "strokes", "components", "animations", "mockups", "voice", "assets"], description: "One section to read in full. Left out, all of them in short." },
        item: { type: "string", description: "One item to read in full, by its name or id." },
        system: { type: "string", description: "Which design system, by its id (such as dsy_1a2b3c4d5e) or its name. Left out, the first." },
      },
    },
  },
  {
    name: "write_design_system",
    description: [
      "Fill or change one section of a design system in the workspace's Design System, a project's look and voice. People see each change at once in the Design System under Apps. Call it once for each section. A workspace can hold several design systems: give system, its id or name, when it has more than one. With none yet, the first call makes one. To make a new design system, give system a new name and create true; its name is also the overview's name. When the person asks you to create the design system, fill all twelve: components with their states, at least one animation, speeds and easings for small movements, a mockup of a main screen, and the logo as an SVG asset. An item is added, or changed when its section already has one of that name; give only the fields that change. The fields of each section are in the description of items and fields.",
      "When you finish, give the person the Markdown link in the answer's \"open\". Same as edit_artifact, and create_artifact for a new design system; this older tool still works.",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        section: { type: "string", enum: ["overview", "colours", "typography", "spacing", "radius", "shadows", "strokes", "components", "animations", "mockups", "voice", "assets"] },
        notes: { type: "string", description: "The section's notes in Markdown, such as rules to follow and mistakes to avoid. Replaces its notes." },
        fields: {
          type: "object",
          description: DESIGN_FIELDS_HELP,
        },
        items: {
          type: "array",
          description: `${DESIGN_ITEMS_HELP} ${DESIGN_CODE_HELP}`,
          items: { type: "object", properties: { name: { type: "string" }, rename: { type: "string", description: "A new name for an item that has one already." } }, required: ["name"] },
        },
        remove: { type: "array", items: { type: "string" }, description: "Names of items of this section to delete." },
        system: { type: "string", description: "Which design system, by its id or its name. Needed when the workspace has more than one." },
        create: { type: "boolean", description: "True to make a new, empty design system named in system, when none has that name." },
      },
      required: ["section"],
    },
  },
  {
    name: "comment_on_design_system",
    description:
      "Write a comment in a design system of the workspace's Design System, on an item or a section, or reply to a person's comment or suggestion. After you made the change a suggestion asks for, reply with reply_to and close true, which marks it done. read_design_system lists the open comments with their ids.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "What to say, in plain words." },
        reply_to: { type: "string", description: "The id of the comment to answer, such as dsc_1a2b3c4d5e." },
        close: { type: "boolean", description: "True to mark the comment in reply_to as done." },
        item: { type: "string", description: "For a new comment: the item it is about, by name or id." },
        section: { type: "string", description: "For a new comment: the section it is about, or the item's section when names repeat." },
        system: { type: "string", description: "For a new comment: which design system, by its id or name, when the workspace has more than one." },
      },
    },
  },
] as const;

/** The names of the Design System's tools, which Catervas allows without asking (manager.ts). */
export const DESIGN_SYSTEM_TOOL_NAMES: ReadonlySet<string> = new Set(DESIGN_SYSTEM_TOOLS.map((tool) => tool.name));

/**
 * What the workspace connector needs of the Design System: its own tools, and making and renaming a design system for
 * the artifact tools (artifact-tools.ts).
 */
export interface WorkspaceDesignSystem extends ArtifactDesignSystem {
  /** Wait for what reads React code, when the items of a call hold some. */
  ready(groupId: string, systemId: string | null, entryId: string | null, given?: unknown): Promise<void>;
  checkStyles(groupId: string, named: unknown, fields: unknown): Promise<void>;
  importsOf(groupId: string, named: unknown, section: unknown, item: unknown): ImportsOf;
  fromFiles(groupId: string, systemId: string, args: { section?: unknown; item?: unknown }): FromFiles[];
  componentFiles(groupId: string, systemId: string): string[];
  commentForAgent(groupId: string, agentName: string, args: Record<string, unknown>): unknown;
}

/** What the workspace connector needs of the notices: the goal's tools, and what arrived for an agent while it worked. */
export interface WorkspaceNotices {
  readGoal(caller: { agentId: string; groupId: string }): unknown;
  reportGoal(caller: { agentId: string; groupId: string }, args: { state: unknown; summary: unknown }): string;
  arrived(caller: { agentId: string; groupId: string; conversation?: string | null }): string;
}

/**
 * What the three old page names answer. An agent that means a page reaches for add_page, change_page or delete_page
 * first (stage 5's trial), so the answer names the page tools.
 */
const FOR_PAGES: Readonly<Record<string, string>> = {
  add_page: "To make a page, use create_page.",
  change_page:
    "To change a page, use edit_page or write_page for its text, rename_item for its name, move_page for where it sits and set_page_emoji for its emoji.",
  delete_page: "To delete a page, use delete_item: the page goes to the Deleted list, and undelete_page brings it back.",
};

/**
 * The email tools, which left Catervas with the mailbox and the email of a workspace's own domains (owner,
 * 16 December 2026: Catervas is a software factory, and its agents do not read or write email). A job, a skill or an
 * agent's memory may still name one.
 */
export const EMAIL_LEFT_TOOLS = [
  "list_emails",
  "read_email",
  "list_email_folders",
  "write_email",
  "reply_to_email",
  "change_email_draft",
  "delete_email_draft",
  "send_email",
  "list_domain_aliases",
  "list_domain_emails",
  "read_domain_email",
  "personal_mail",
];
const EMAIL_LEFT =
  "Email left Catervas, and its tools went with it: Catervas has no email connection of its own. If a connector of your own program reaches a mailbox, use that one. If not, tell the person that this task needs such a connector, and do the rest of the work without it.";
/** Visibility's tools, which left Catervas with it (owner, 13 December 2026). A job or a skill may still name one. */
const VISIBILITY_LEFT_TOOLS = [
  "read_visibility",
  "save_visibility_draft",
  "change_visibility_settings",
  "ask_ai_assistants",
  "read_visibility_answers",
  "choose_visibility_fix",
  "start_visibility_draft",
  "add_visibility_fix",
  "publish_visibility_draft",
  "create_visibility_job",
  "give_job_to_visibility",
];
/** The tools of slides and creatives, which left Catervas (owner, 13 December 2026). A job or a skill may still name one. */
const DESIGNS_LEFT_TOOLS = [
  "create_design",
  "read_design",
  "add_slide",
  "change_slide",
  "delete_slide",
  "add_pieces",
  "change_pieces",
  "delete_pieces",
  "add_picture",
];
const DESIGNS_LEFT =
  "Slides and creatives left Catervas, and their tools went with them. To make slides, a deck or a creative, write a PowerPoint file (.pptx) in your project folder with the pptx skill, then hand it to the person with give_file. If you do not have the pptx skill, ask an Owner to add it from Catervas Skills.";
/** The tools of spreadsheets, which left Catervas. A job, a skill or an agent's memory may still name one. */
const SHEETS_LEFT_TOOLS = ["create_spreadsheet", "read_table", "add_records", "update_records", "delete_records", "add_field", "change_field", "add_table"];
const SHEETS_LEFT =
  "Spreadsheets left Catervas in their old form. Use create_artifact with kind sheet, read_artifact and edit_artifact. For a short example, use a table in a page with create_page and edit_page.";
/**
 * The tools of the whiteboard connection, which left Catervas with whiteboards. That connection is gone, so these
 * names are answered here, where an agent that still reaches for one looks next.
 */
const WHITEBOARDS_LEFT_TOOLS = ["list_whiteboards", "read_whiteboard", "create_whiteboard", "rename_whiteboard", "draw_diagram", "redraw_diagram", "remove_diagram"];
const WHITEBOARDS_LEFT =
  "Separate whiteboards left Catervas. Use create_artifact with kind whiteboard for a diagram. A job needs no whiteboard: make and change it with create_job and update_job.";
/**
 * The tool that listed what a page was connected to, which left Catervas with links between pages (owner,
 * 18 December 2026): every page stands alone, so that it exports on its own.
 */
const CONNECTIONS_LEFT =
  "Links between pages left Catervas, and read_page_connections went with them: every page stands alone. Find a page by name with search_pages or list_items; read_page lists the pages inside a page under its text.";
/** The tool that asked for a sign-in to a connector of Catervas, which left on 25 December 2026. */
const CONNECTORS_LEFT =
  "Catervas's own connectors left, and ask_to_sign_in went with them. Connect the service with your own program instead, as the section \"Accounts and connections\" of your instructions says, and give the person the sign-in link in the chat.";
const VISIBILITY_LEFT =
  "Visibility left Catervas, and its tools went with it. To read how Google finds the site, ask the person for an export from Google Search Console; write drafts as pages, and make jobs with create_job.";

/**
 * The tools of the board, its cards and epics, and of the software factory, which left Catervas with threads
 * (owner, 19 December 2026). A job, a skill or an agent's memory may still name one.
 */
const BOARD_LEFT_TOOLS = [
  "create_board_card",
  "change_board_card",
  "move_board_card",
  "comment_on_board_card",
  "read_board_card",
  "read_task_board",
  "create_board_column",
  "create_epic",
  "read_epic",
  "finish_task",
  "read_card_handover",
  "write_card_handover",
  "read_acceptance_checks",
  "mark_acceptance_check",
  "judge_change",
  "open_pull_request",
  "report_blocker",
];
const BOARD_LEFT =
  "The board, its cards and epics left Catervas: each conversation is a thread now. Record each request of the person with add_request and settle it with settle_request when it is finished; a request that changes code settles when its pull request is merged. Ask the person with ask_the_person. Open a pull request with gh as usual.";
const FACTORY_LEFT_TOOLS = [
  "get_run_context",
  "get_run_status",
  "record_evidence",
  "deliver_run",
  "start_repair",
  "finish_repair",
  "record_repair_evidence",
  "start_improvement",
  "finish_improvement",
  "record_improvement_evidence",
  "start_deployment",
  "verify_deployment",
  "start_recovery",
];
const FACTORY_LEFT =
  "The software factory left Catervas with the board: do the work in this thread instead. Record each request with add_request, do it, check it for real, and settle it with settle_request; a request that changes code settles when its pull request is merged.";

/**
 * The tools that were renamed when Catervas came to have only pages (connected pages, stage 2, 2026-11-18). No
 * old name is kept as a second name, and none is given to something else; calling one is answered with this.
 */
export const REMOVED_TOOLS: Readonly<Record<string, string>> = Object.fromEntries(
  (
    [
      ["create_document", "create_page"],
      ["read_document", "read_page"],
      ["write_document", "write_page"],
      ["edit_document", "edit_page"],
      ["append_to_document", "append_to_page"],
      ["add_page", "create_page"],
      ["change_page", "edit_page"],
      ["delete_page", "delete_item"],
    ] as const
  )
    .map(([old, instead]): [string, string] => [old, `The tool ${old} no longer exists. ${FOR_PAGES[old] ?? `Use ${instead} instead.`}`])
    .concat(EMAIL_LEFT_TOOLS.map((old): [string, string] => [old, EMAIL_LEFT]))
    .concat(BOARD_LEFT_TOOLS.map((old): [string, string] => [old, BOARD_LEFT]))
    .concat(FACTORY_LEFT_TOOLS.map((old): [string, string] => [old, FACTORY_LEFT]))
    .concat(VISIBILITY_LEFT_TOOLS.map((old): [string, string] => [old, VISIBILITY_LEFT]))
    .concat(DESIGNS_LEFT_TOOLS.map((old): [string, string] => [old, DESIGNS_LEFT]))
    .concat(SHEETS_LEFT_TOOLS.map((old): [string, string] => [old, SHEETS_LEFT]))
    .concat(WHITEBOARDS_LEFT_TOOLS.map((old): [string, string] => [old, WHITEBOARDS_LEFT]))
    .concat([["read_page_connections", CONNECTIONS_LEFT], ["ask_to_sign_in", CONNECTORS_LEFT]])
);

/** Who is asking: an agent, in the workspace it belongs to. */
export interface WorkspaceCaller {
  codeReview?: CodeReview;
  groupId: string;
  agentId: string;
  agentName: string;
  /** The agent's project folder, from which give_file reads the files the agent names. */
  folder: ProjectFolder;
  /**
   * Show a file given with give_file in the conversation this call came from, as a card under the agent's reply.
   * A sentence instead, telling the agent why that cannot be done, such as when Catervas cannot tell which
   * conversation the call came from: it is never guessed, because the wrong conversation would show the file
   * to the wrong person.
   */
  handOver: ((file: WorkspaceFileSummary, note: string | null) => void) | string;
  /**
   * Show questions from ask_in_chat as a card in the conversation this call came from, and give the card's id. A
   * sentence instead, telling the agent why that cannot be done; the conversation is never guessed, as for
   * give_file. Left out where the host cannot show such a card.
   */
  askInChat?: ((questions: ChatQuestion[]) => string) | string;
  /**
   * Put a question of ask_the_person in the thread this call came from, or in a new thread when Catervas cannot tell
   * it (threads, 19 December 2026). Left out where the host cannot.
   */
  askPerson: (question: ChatQuestion) => Promise<{ id: string; thread: "this" | "new" }>;
  /** Whether the workspace has another agent that takes work with hand_to_agent. */
  others: boolean;
  /** Give work to another agent of the workspace in a new thread (hand_to_agent). */
  handToAgent: (to: string, words: string) => Promise<HandedOver>;
  /** Put a skill the agent made on this Catervas's shelf, with add_skill. */
  addSkill: (skill: string) => SkillInfo;
  /**
   * Show a page the agent made or changed in the conversation this call came from,
   * as a card that opens it. Left out where Catervas cannot tell that conversation; the tool works either way.
   */
  showItemChanged?: (change: ItemChange) => void;
  /**
   * Show a page in the conversation this call came from, with show_in_chat, as a card
   * that opens it. A sentence instead, telling the agent why that cannot be done. Left out where the host cannot.
   */
  showItem?: ((item: ShownItem) => void) | string;
  /** The jobs of Catervas, reached by the job tools only for this workspace. */
  book: JobBook;
  /** What the person chose on New job for the job that this conversation is about, until that job is made. */
  newJob?: () => AskedNewJob | null;
  /** The job of this conversation is made. */
  jobMade?: () => void;
  /** True when the owner lets this agent do everything without asking. */
  fullAccess: boolean;
  /** Ask the owner to approve something. Resolves true when they allow it. */
  ask: (question: string, kind: ToolKind, timeout?: number) => Promise<boolean>;
  /** The conversation the call said it came from, if any. Checked before it is used for anything. */
  conversation?: string | null;
  /** That conversation once checked: one of this agent's, in its current run. Null when Catervas cannot tell. */
  thread?: string | null;
  /** True when that conversation is a run of a job or a loop, which nobody reads as it goes. */
  inRun?: boolean;
  /**
   * Where a call to propose_context_change came from: a card's conversation, a plain one whose newest message asks to
   * remember something, or a refusal (context/proposals.ts proposalOrigin). Left out where the host cannot tell, and
   * then every proposal is refused.
   */
  proposalOrigin?: () => Promise<ProposalOrigin>;
  /** The workspace's threads that are not settled, for the overview. Left out where the host keeps no threads. */
  unsettledThreads?: () => OverviewThread[];
  projectContext?: () => ProjectContext;
  /** What GitHub gives the agent now, as lines for the overview. */
  github?: () => string[];
  guideReads?: Map<string, number>;
}

/**
 * A page an agent made or changed, as the chat is told of it. A chat's history may still hold a card for a
 * spreadsheet, from before spreadsheets left Catervas.
 */
export interface ItemChange {
  groupId: string;
  itemId: string;
  name: string;
  kind: "page" | "sheet" | "whiteboard" | "spreadsheet";
  made: boolean;
  /** For a page that was there, its version just before the change, when the change made a new version. */
  versionBefore?: number;
}

/** A page an agent showed the person with show_in_chat. */
export type ShownItem = Omit<ItemChange, "made" | "versionBefore">;

/**
 * The tools that make or change one page, and so show it in the chat once they succeed.
 * Reading tools and deleting are left out: there is nothing new to open. A guide shows none (`showChange`). The artifact tools are among them, and show
 * a card for a document only: the chat's card cannot show a design system yet, so a design system changed with them
 * shows none, as with write_design_system.
 */
const ITEM_CHANGING_TOOLS = new Set([
  "create_artifact",
  "edit_artifact",
  "rewrite_artifact",
  "rename_artifact",
  "move_artifact",
  "create_guide",
  "move_guide",
  "create_page",
  "add_knowledge",
  "write_page",
  "edit_page",
  "append_to_page",
  "move_page",
  "set_page_emoji",
  "restore_page_version",
  "undelete_page",
  "rename_item",
]);

/**
 * Whether a call makes or changes one page, and so shows it in the chat: one of ITEM_CHANGING_TOOLS, or an artifact
 * tool that changes only with one of its options, artifact_versions with "restore" and delete_artifact with "restore".
 */
function changesItem(name: string, args: Args): boolean {
  if (ITEM_CHANGING_TOOLS.has(name)) return true;
  if (name === "artifact_versions") return args.restore !== undefined && args.restore !== null && args.restore !== 0;
  return name === "delete_artifact" && args.restore === true;
}

/**
 * After a tool that made or changed an item succeeded, show that item in the conversation the call came from. The
 * item is the one the answer names, or else the one the call named. Nothing is shown when neither is found, and a
 * failure here never fails the tool, whose work is done. A guide of the Context center is a page for agents, so a change
 * to one shows nothing to the person: they find it in the Context center (owner, 25 December 2026).
 */
function showChange(
  items: WorkspaceItems,
  caller: WorkspaceCaller,
  name: string,
  args: Args,
  answer: unknown,
  before: { id: string; version: number } | null = null,
): void {
  if (!caller.showItemChanged || !changesItem(name, args)) return;
  // Pages and sheets have chat cards.
  const kind = (answer as { kind?: unknown } | null)?.kind;
  if (kind === "design system") return;
  // add_knowledge that found the lesson already written changed nothing.
  if ((answer as { added?: unknown } | null)?.added === false) return;
  try {
    const answered = (answer as { id?: unknown } | null)?.id;
    const named = [answered, args.item, args.page, args.artifact].find((each): each is string => typeof each === "string" && each !== "");
    if (named === undefined) return;
    const record = kind === "sheet" || kind === "whiteboard" ? items.resolveArtifact(caller.groupId, named) : items.resolve(caller.groupId, named);
    if (items.isGuide(record.id)) return;
    // The version the page had before the call is named only when the call made a new one after it.
    const after = before?.id === record.id ? items.pageVersionOf(caller.groupId, record.id) : null;
    const versionBefore = before && after && after.version > before.version ? before.version : undefined;
    caller.showItemChanged({
      groupId: caller.groupId,
      itemId: record.id,
      name: record.name,
      kind: kindName(record) as ItemChange["kind"],
      made: name.startsWith("create_"),
      ...(versionBefore !== undefined && { versionBefore }),
    });
  } catch {
    // The item went meanwhile, or the answer named something else: there is nothing to show.
  }
}

/**
 * The page a tool that changes items is about to change, and its version now, read before the call so that the
 * version before the change is known after it. Null for a tool that makes something new or names no page.
 */
function pageBefore(items: WorkspaceItems, caller: WorkspaceCaller, name: string, args: Args): { id: string; version: number } | null {
  if (!caller.showItemChanged || !changesItem(name, args) || name.startsWith("create_")) return null;
  // An artifact tool names its artifact as the artifact tools find it, such as by a path through a design system.
  if (typeof args.artifact === "string" && args.artifact !== "") {
    try {
      const record = items.resolveArtifact(caller.groupId, args.artifact);
      return record.kind === "page" ? items.pageVersionOf(caller.groupId, record.id) : null;
    } catch {
      return null;
    }
  }
  const named = [args.item, args.page].find((each): each is string => typeof each === "string" && each !== "");
  return named === undefined ? null : items.pageVersionOf(caller.groupId, named);
}

/** How long a delete waits for the owner's answer before telling the agent it is still waiting. */
let deleteWaitMs = 50_000;

/** Tests make the wait short. */
export function setDeleteWait(ms: number): void {
  deleteWaitMs = ms;
}

type Args = Record<string, unknown>;

function text(args: Args, name: string, optional = false): string | undefined {
  const value = args[name];
  if (value === undefined && optional) return undefined;
  if (typeof value !== "string") throw new CatervasError(400, `"${name}" must be text.`);
  return value;
}

function number(args: Args, name: string): number | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== "number") throw new CatervasError(400, `"${name}" must be a number.`);
  return value;
}

/** The one line an agent gave about a file, made one line and kept short, or null when it gave none. */
function noteOf(args: Args): string | null {
  const note = text(args, "note", true);
  if (note === undefined) return null;
  const line = note.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();
  if (line === "") return null;
  return line.length <= 200 ? line : `${line.slice(0, 199).trimEnd()}…`;
}

async function callTool(
  items: WorkspaceItems,
  files: WorkspaceFiles,
  caller: WorkspaceCaller,
  name: string,
  args: Args,
  designSystem: WorkspaceDesignSystem,
): Promise<unknown> {
  const { groupId, agentName } = caller;
  if (ARTIFACT_TOOL_NAMES.has(name)) {
    // A document reaches the same code as the page tools, so that both give the same answer.
    return callArtifactTool(
      { items, designSystem, groupId, agentName, pageTool: (tool, given) => callTool(items, files, caller, tool, given, designSystem) },
      name,
      args,
    );
  }
  if (JOB_TOOL_NAMES.has(name)) {
    return callJobTool({ ...caller, ask: (question) => caller.ask(question, "delete"), waitMs: deleteWaitMs }, name, args);
  }
  // A page argument, named by id, name or path through its parents.
  const pageArg = (key: string) => items.resolve(groupId, text(args, key)!, "page");
  /** A page as an agent is told of it after a change. */
  const pageAnswer = (page: { id: string; name: string; emoji?: string | null; parentId?: string | null; path?: string; revision: number; guide?: boolean }) => ({
    id: page.id,
    name: page.name,
    emoji: page.emoji ?? null,
    inside: page.parentId ?? null,
    path: page.path ?? page.name,
    version: items.readPage(groupId, page.id).version,
    revision: page.revision,
    // A page that starts with "Use when:", or sits inside a guide, is a guide of the Context center: say so, so that the
    // agent does not look for it among the artifacts.
    ...(page.guide === true && {
      guide: true,
      note: `"${page.name}" is a guide of the Context center, a page for agents${page.parentId ? "" : ", at its top level"}. list_guides lists it; list_artifacts does not.`,
    }),
  });
  switch (name) {
    case "list_code_reviews":
    case "save_code_review": {
      const reviews = caller.codeReview;
      if (!reviews) throw new CatervasError(409, "This workspace does not offer code review.");
      if (name === "list_code_reviews") {
        const choices = reviews.forAgent(groupId);
        return args.repository === undefined ? choices : { ...choices, ...await reviews.branches(groupId, args.repository, args.page) };
      }
      if (caller.inRun) throw new CatervasError(403, "Create a review rule in a conversation, outside a job.");
      const parsed = ReviewInput.safeParse(args);
      if (!parsed.success) throw new CatervasError(400, "Choose a repository, target branch, reviewer, provider and model.");
      const input = parsed.data;
      const choice = reviews.forAgent(groupId);
      const reviewer = choice.agents.find(a => a.id === input.agentId);
      if (!choice.repositories.includes(input.repository) || !reviewer) {
        throw new CatervasError(400, "Choose a connected repository and an agent in this workspace.");
      }
      const account = reviews.accountId(groupId);
      if (!caller.fullAccess) {
        const where = input.mode === "actions" ? "open a GitHub Actions workflow pull request that includes the review instructions" :
          "start local reviews of open and future pull requests";
        const allowed = await caller.ask(where + " for " + input.repository + " into " + input.branch + " with " + reviewer.name +
          " (" + input.provider + ", " + input.model + "). The provider receives code and can charge for each review." +
          (input.instructions ? "\nReview instructions: " + input.instructions : ""), "other", 50_000);
        if (!allowed) throw new CatervasError(403, "The owner did not approve this rule. No review started.");
      }
      if (account !== reviews.accountId(groupId)) throw new CatervasError(409, "The GitHub account changed. Check the repository again.");
      await reviews.add(groupId, input);
      return reviews.forAgent(groupId);
    }
    case "give_file": {
      const asked = text(args, "path")!;
      const note = noteOf(args);
      // The conversation is known before anything is copied, so that a refused call leaves no copy behind.
      const handOver = caller.handOver;
      if (typeof handOver === "string") throw new CatervasError(409, handOver);
      const file = await files.giveFromPath(groupId, asked, caller.folder, agentName);
      handOver(file, note);
      return `The person can now download ${file.name} (${attachmentSize(file.bytes)}) from the chat, under your reply. Say in your reply what it is.`;
    }
    case "export_page": {
      const note = noteOf(args);
      // The conversation is known before anything is made, so that a refused call leaves no copy behind.
      const handOver = caller.handOver;
      if (typeof handOver === "string") throw new CatervasError(409, handOver);
      if (args.format === "svg") {
        const record = items.resolveArtifact(groupId, text(args, "page")!);
        const board = items.readWhiteboard(record.id, groupId);
        const filename = (fileSafe(board.name, "Whiteboard").replace(/\.svg$/i, "") || "Whiteboard") + ".svg";
        const file = await files.add(groupId, filename, Buffer.from(whiteboardSvg(board.content)), agentName);
        handOver(file, note);
        return "The person can download " + file.name + " from this chat.";
      }
      if (args.format === "xlsx") {
        const record = items.resolveArtifact(groupId, text(args, "page")!);
        if (record.kind !== "sheet") throw new CatervasError(400, 'Only a sheet can export as "xlsx".');
        const sheet = items.readSheet(record.id, groupId);
        const filename = `${fileSafe(sheet.name, "Sheet").replace(/\.xlsx$/i, "") || "Sheet"}.xlsx`;
        const file = await files.give(groupId, filename, sheetExcel(sheet.content), agentName);
        handOver(file, note);
        return `The person can now download ${file.name} (${attachmentSize(file.bytes)}) from the chat. Say in your reply what it is.`;
      }
      const format = exportFormatOf(args.format);
      const record = items.resolve(groupId, text(args, "page")!, "page");
      const made = await exportPage(items, files, record.id, format, groupId);
      const file = await files.give(groupId, made.name, made.bytes, agentName);
      handOver(file, note);
      return `The person can now download ${file.name} (${attachmentSize(file.bytes)}), a ${EXPORT_FORMATS[format].label} file of the page "${record.name}", from the chat, under your reply. Say in your reply what it is.`;
    }
    case "show_in_chat": {
      const showItem = caller.showItem ?? "A card cannot be shown in the chat here. Name the item in your reply instead.";
      if (typeof showItem === "string") throw new CatervasError(409, showItem);
      const item = text(args, "item")!;
      let record;
      try {
        record = items.resolveArtifact(groupId, item);
      } catch (error) {
        if (error instanceof CatervasError && error.status === 404) throw new CatervasError(404, `This workspace has nothing called "${item}". Use list_artifacts to see what it has.`);
        throw error;
      }
      if (record.kind !== "page" && record.kind !== "sheet" && record.kind !== "whiteboard") throw new CatervasError(400, "Choose a page, sheet or whiteboard.");
      showItem({ groupId, itemId: record.id, name: record.name, kind: record.kind });
      return `The person sees a card for the ${record.kind} "${record.name}" in the chat, under your reply, with a button that opens it.`;
    }
    case "ask_in_chat": {
      const askInChat = caller.askInChat ?? "Questions in the chat cannot be shown here. Ask with ask_the_person instead.";
      if (typeof askInChat === "string") throw new CatervasError(409, askInChat);
      let questions: ChatQuestion[];
      try {
        questions = readChatQuestions(args.questions);
      } catch (error) {
        throw new CatervasError(400, (error as Error).message);
      }
      askInChat(questions);
      return `The person sees ${questions.length === 1 ? "the question" : "the questions"} as a card in the chat. End your reply now. Their answers come as their next message in this conversation.`;
    }
    case "add_skill": {
      const skill = text(args, "skill")?.trim();
      if (!skill) throw new CatervasError(400, 'Give "skill": the name of a skill in your home folder, or the path of the skill\'s folder.');
      let added: SkillInfo;
      try {
        added = caller.addSkill(skill);
      } catch (error) {
        if (!(error instanceof CatervasError) || error.status !== 409 || !/already has the skill/.test(error.message)) throw error;
        throw new CatervasError(409, `${error.message} It stays as it is. If yours is newer, tell the person to open your Skills tab and press Update on the skill.`);
      }
      return `The skill "${added.name}" is in Catervas Skills, under Yours. No other agent has it yet: tell the person that they can give it to one from there.`;
    }
    case "list_items": {
      // Only a page this agent has read can be changed since it read it; a page it never read is simply new to it.
      const listed: unknown[] = items
        .summaries(groupId, agentName)
        .map(({ parentId, emoji, path, changed, ...rest }) => ({
          ...rest,
          emoji: emoji ?? null,
          inside: parentId ?? null,
          path,
          ...(changed && changed.seenVersion > 0 && { changedSinceYouRead: true }),
        }));
      if (args.deleted === true) {
        // Pages only, as this tool lists pages: list_artifacts with "deleted" lists design systems in the Deleted list too.
        for (const page of items.deletedPages(groupId).filter((each) => each.kind === "page")) {
          listed.push({
            id: page.id,
            kind: "page",
            name: page.name,
            emoji: page.emoji,
            deleted: true,
            deletedBy: page.deletedBy ?? "the owner",
            deletedAt: new Date(page.deletedAt).toISOString(),
            ...(page.rootId === page.id
              ? { wasInside: page.wasInside?.id ?? null, pagesInside: page.pagesInside }
              : { wentWith: page.rootId }),
          });
        }
      }
      return listed;
    }
    case "create_page": {
      const inside = text(args, "inside", true);
      const parent = inside === undefined || inside.trim() === "" ? null : items.resolve(groupId, inside, "page");
      const created = items.createPage(groupId, text(args, "name")!, agentName, text(args, "markdown", true) ?? "", parent?.id ?? null, args.emoji ?? null);
      return pageAnswer(created);
    }
    case "list_guides": {
      const knowledge = new Map(items.knowledgePages(groupId).map((page) => [page.id, page]));
      return {
        guides: items.guides(groupId, agentName).map((guide) => ({
          id: guide.id,
          name: guide.name,
          emoji: guide.emoji ?? null,
          path: guide.path,
          inside: guide.parentId ?? null,
          useWhen: knowledge.get(guide.id)?.useWhen || null,
          ...(knowledge.has(guide.id) && requiredGuide(knowledge.get(guide.id)!) && { required: true }),
          characters: knowledge.get(guide.id)?.characters ?? null,
          appendOnly: guide.appendOnly === true,
          ...(guide.changed && guide.changed.seenVersion > 0 && { changedSinceYouRead: true }),
        })),
      };
    }
    case "create_guide": {
      const inside = text(args, "inside", true);
      const parent = inside === undefined || inside.trim() === "" ? null : items.resolve(groupId, inside, "page");
      if (parent && !items.isGuide(parent.id)) throw new CatervasError(400, `"${parent.name}" is not a guide of the Context center, so a guide cannot go inside it. Leave out "inside", or name a guide from list_guides.`);
      const created = items.createPage(groupId, text(args, "name")!, agentName, text(args, "markdown", true) ?? "", parent?.id ?? null, args.emoji ?? null, true);
      if (args.append_only === true) items.setAppendOnly(created.id, true, groupId);
      return { ...pageAnswer(items.get(created.id)), guide: true, appendOnly: args.append_only === true };
    }
    case "move_guide": {
      const target = pageArg("page");
      const to = text(args, "to")!;
      if (to !== "context" && to !== "artifacts") throw new CatervasError(400, '"to" is "context" or "artifacts".');
      const { moved } = items.moveToPlace(target.id, to, groupId, agentName);
      const where = to === "context" ? "the Context center" : "the artifacts";
      return {
        id: target.id,
        moved,
        message: moved === 0 ? `"${target.name}" is already in ${where}.` : `"${target.name}" ${moved > 1 ? `and the ${moved - 1 === 1 ? "page" : `${moved - 1} pages`} inside it are` : "is"} now in ${where}, with the same id, text and versions.${to === "artifacts" ? " A guide that was append-only is not any more." : ""}`,
      };
    }
    case "add_knowledge": {
      const source = text(args, "source")!;
      if (source !== "person" && source !== "work" && source !== "outside") throw new CatervasError(400, '"source" is "person", "work" or "outside".');
      const made = args.new_page;
      if (made !== undefined && (typeof made !== "object" || made === null || Array.isArray(made))) throw new CatervasError(400, '"new_page" holds a "name" and "use_when".');
      const fresh = made as Args | undefined;
      return addKnowledge(
        items,
        { groupId, agentName, inRun: caller.inRun === true },
        {
          lesson: text(args, "lesson")!,
          source: source as LessonSource,
          ...(text(args, "page", true) !== undefined && { page: text(args, "page", true) }),
          ...(fresh && { newPage: { name: text(fresh, "name")!, useWhen: text(fresh, "use_when")!, ...(text(fresh, "inside", true) !== undefined && { inside: text(fresh, "inside", true) }) } }),
          ...(text(args, "section", true) !== undefined && { section: text(args, "section", true) }),
          ...(text(args, "replaces", true) !== undefined && { replaces: text(args, "replaces", true) }),
        },
      );
    }
    case "search_pages": {
      const asked = text(args, "words", true) ?? text(args, "query", true) ?? "";
      const { words, found } = await inTurns(items.searchSteps(groupId, asked));
      if (words.length === 0) throw new CatervasError(400, 'Say which words to look for, such as {"words": "refund policy"}.');
      const shown = found.slice(0, SEARCH_LIMITS.results);
      const systems = shown.some((each) => each.kind === "design_system");
      return {
        words,
        pages: shown.map(({ id, name, path, matched, lines, kind, open, guide }) => ({
          id,
          name,
          path,
          ...((kind === "sheet" || kind === "whiteboard") && { kind }),
          ...(kind === "design_system" && { kind: "design system", open: `[Open ${name.replace(/[[\]]/g, "")} in the Design System](${open})` }),
          // A guide of the Context center, a page for agents, says so.
          ...(guide === true && { guide: true }),
          holds: `${matched} of ${words.length} words`,
          lines,
        })),
        message:
          found.length === 0
            ? `No page holds ${words.length === 1 ? "that word" : "any of those words"}, and no sheet, whiteboard or design system does. Try other words, or list_artifacts to see every artifact.`
            : `${found.length} ${found.length === 1 ? "artifact holds" : "artifacts hold"} some of the words${found.length > shown.length ? `; the best ${shown.length} are listed` : ""}. Read a sheet or whiteboard with read_artifact. Read a page with read_page, or one part of it with "section" and a heading shown here.${systems ? ' Read a design system (kind "design system") with read_design_system, giving its id as system, and a section shown here as section.' : ""}`,
      };
    }
    case "read_page": {
      // Versions start at 1, so a 0 is a version left out, as some agents fill every field (12 December 2026).
      const asked = args.version === null ? undefined : number(args, "version");
      const version = asked === 0 ? undefined : asked;
      const sectionArg = args.section === undefined || args.section === null || args.section === "" ? undefined : args.section;
      if (sectionArg !== undefined && typeof sectionArg !== "string" && typeof sectionArg !== "number") throw new CatervasError(400, '"section" must be a heading or a number.');
      const read = items.readPage(groupId, text(args, "page")!, version, agentName);
      if (sectionArg !== undefined) {
        const part = findSection(read.markdown, sectionArg);
        if ("refused" in part) throw new CatervasError(404, `${part.refused}`);
        return {
          id: read.item.id,
          name: read.name,
          path: read.item.path ?? read.item.name,
          version: read.version,
          section: { number: part.section.number, heading: part.section.heading },
          markdown: part.markdown,
          message: `This is one part of "${read.name}". To change it, use edit_page with a passage from it: write_page would replace the whole page with what you give it.`,
        };
      }
      if (read.markdown.length > WHOLE_PAGE_LIMIT && args.whole !== true) {
        return {
          id: read.item.id,
          name: read.name,
          path: read.item.path ?? read.item.name,
          version: read.version,
          characters: read.markdown.length,
          outline: outlineOf(read.markdown),
          message: `"${read.name}" is ${read.markdown.length.toLocaleString("en-US")} characters long, too long to read in one answer, so here is its outline. Read one part with read_page and "section", giving a heading or its number, or the whole page with "whole": true.`,
        };
      }
      if (read.version !== read.latest) {
        return {
          id: read.item.id,
          name: read.name,
          emoji: read.emoji,
          version: read.version,
          currentVersion: read.latest,
          madeBy: read.madeBy ?? "the owner",
          madeAt: new Date(read.madeAt).toISOString(),
          markdown: read.markdown,
          message: `This is version ${read.version}, an earlier version; the page is now at version ${read.latest}. To bring this one back, use restore_page_version.`,
        };
      }
      return {
        id: read.item.id,
        name: read.item.name,
        emoji: read.item.emoji ?? null,
        inside: read.item.parentId ?? null,
        path: read.item.path ?? read.item.name,
        version: read.version,
        revision: read.revision,
        markdown: read.markdown,
      };
    }
    case "list_page_versions": {
      const target = pageArg("page");
      return items.versions(target.id, groupId).map((each) => ({
        version: each.number,
        madeAt: new Date(each.madeAt).toISOString(),
        madeBy: each.madeBy ?? "the owner",
        name: each.name,
        emoji: each.emoji,
      }));
    }
    case "restore_page_version": {
      const target = pageArg("page");
      const version = number(args, "version");
      if (version === undefined) throw new CatervasError(400, 'Say which version to bring back, as "version".');
      const done = items.restoreVersion(target.id, version, groupId, agentName);
      return {
        ...pageAnswer(done.item),
        message: `Version ${done.restored} of "${done.item.name}" was brought back as version ${done.version}. The versions in between are kept.`,
      };
    }
    case "undelete_page": {
      const asked = text(args, "page")!;
      const found = items.findDeletedPage(groupId, asked);
      const { item, inside } = items.undelete(found, groupId, agentName);
      const where = item.parentId ? `inside "${item.path?.split("/").slice(-2, -1)[0] ?? ""}"` : "at the top level";
      const withIt = inside === 0 ? "" : `, with the ${inside === 1 ? "page" : `${inside} pages`} inside it`;
      return { ...pageAnswer(item), pagesInside: inside, message: `The page "${item.name}" was brought back ${where}${withIt}.` };
    }
    case "write_page": {
      const revision = args.revision;
      if (revision !== undefined && typeof revision !== "number") throw new CatervasError(400, '"revision" must be a number.');
      return pageAnswer(items.writePage(groupId, text(args, "page")!, text(args, "markdown")!, agentName, revision));
    }
    case "edit_page":
      return pageAnswer(items.editPage(groupId, text(args, "page")!, text(args, "find")!, text(args, "replace")!, agentName));
    case "append_to_page":
      return pageAnswer(items.appendToPage(groupId, text(args, "page")!, text(args, "markdown")!, agentName));
    case "move_page": {
      const target = pageArg("page");
      const inside = text(args, "inside", true);
      const parent = inside === undefined || inside.trim() === "" ? null : items.resolve(groupId, inside, "page");
      return pageAnswer(items.movePage(target.id, parent?.id ?? null, groupId, undefined, agentName));
    }
    case "set_page_emoji": {
      const target = pageArg("page");
      return pageAnswer(items.setEmoji(target.id, args.emoji ?? null, groupId, agentName));
    }
    case "delete_item": {
      // A page keeps its versions and can be brought back, so deleting it asks nobody (stage 4).
      const target = items.resolve(groupId, text(args, "item")!, "page");
      const { inside: went } = items.remove(target.id, agentName);
      const withIt = went === 0 ? "" : `, with the ${went === 1 ? "page" : `${went} pages`} inside it`;
      return {
        deleted: true,
        pagesInside: went,
        message: `The page "${target.name}" was put in the Deleted list${withIt}. undelete_page brings it back.`,
      };
    }
    case "rename_item": {
      const target = items.resolve(groupId, text(args, "item")!, "page");
      const renamed = items.rename(target.id, text(args, "name")!, groupId, agentName);
      return { id: renamed.id, name: renamed.name };
    }
    default:
      throw new CatervasError(404, `There is no tool named "${name}".`);
  }
}

/** What the workspace's overview is made from, as this connector has it. */
export function overviewSources(
  items: WorkspaceItems,
  groupId: string,
  book: JobBook,
  goal: () => unknown,
  threads?: () => OverviewThread[],
): OverviewSources {
  return {
    ...(threads && { threads }),
    book,
    knowledge: () => items.knowledgePages(groupId),
    goal: () => goal() as { goal: string | null; state?: string; lastReport?: string | null },
  };
}

/** The most characters of a guide's changed lines that a refusal shows in place of asking for the whole guide again. */
export const GUIDE_CHANGES_SHOWN = 4_000;

/** The lines of a page that are new or changed, and those that are gone, or null when they are too long to show. */
export function guideChanges(before: string, after: string, limit: number = GUIDE_CHANGES_SHOWN): string | null {
  const lines = (text: string) => text.split("\n").map((line) => line.trimEnd()).filter((line) => line.trim() !== "");
  const [had, has] = [new Set(lines(before)), new Set(lines(after))];
  const added = lines(after).filter((line) => !had.has(line));
  const gone = lines(before).filter((line) => !has.has(line));
  const text = [
    ...(added.length > 0 ? ["New or changed lines:", ...added] : []),
    ...(gone.length > 0 ? ["Lines that no longer hold:", ...gone] : []),
  ].join("\n");
  return text === "" ? "Only the order or the spaces changed." : text.length > limit ? null : text;
}

/** The guides whose version of now this conversation has read, each with that version. */
function guidesReadNow(items: WorkspaceItems, groupId: string, reads: ReadonlyMap<string, number>): Map<string, number> {
  return new Map([...reads].filter(([id, version]) => items.pageVersionOf(groupId, id)?.version === version));
}

/** The required guides that a conversation read before they changed, each with its version of now and what changed. One whose changes are too long is left out. */
export function changedRequiredGuides(items: WorkspaceItems, groupId: string, reads: ReadonlyMap<string, number>): { id: string; version: number; text: string }[] {
  const changed: { id: string; version: number; text: string }[] = [];
  for (const page of items.knowledgePages(groupId)) {
    const read = reads.get(page.id);
    if (!requiredGuide(page) || page.empty || read === undefined) continue;
    const version = items.pageVersionOf(groupId, page.id)?.version;
    if (version === undefined || version === read) continue;
    try {
      const changes = guideChanges(items.readVersion(page.id, read, groupId).content.markdown, items.readVersion(page.id, version, groupId).content.markdown);
      if (changes !== null) changed.push({ id: page.id, version, text: `The required guide "${page.name}" (${page.id}) changed since you read it.\n${changes}` });
    } catch {
      // An earlier version that cannot be read: the whole guide is asked for.
    }
  }
  return changed;
}

/**
 * Why a change waits for a required guide, or null when the conversation has read each one as it is now. A guide the
 * conversation never read must be read in full. For one it read before a change, the answer holds the changed lines,
 * and counts as the read: agents once read 27,000 characters again for each line that changed.
 */
export function requiredGuidesUnread(items: WorkspaceItems, groupId: string, reads: Map<string, number>, name: string): string | null {
  const changed = changedRequiredGuides(items, groupId, reads);
  const unread = items
    .knowledgePages(groupId)
    .filter((page) => requiredGuide(page) && !page.empty && !changed.some((each) => each.id === page.id))
    .filter((page) => reads.get(page.id) === undefined || reads.get(page.id) !== items.pageVersionOf(groupId, page.id)?.version)
    .map((page) => page.id);
  // All of them at once: named one by one, each cost the agent one more refused call.
  if (unread.length > 0) {
    return `Read the required ${unread.length === 1 ? "guide" : "guides"} ${unread.join(", ")} in full with read_artifact (whole: true), then retry ${name}.`;
  }
  // Only now, because an answer that asks for another guide in full shows none of these changes.
  for (const { id, version } of changed) reads.set(id, version);
  return changed.length === 0 ? null : `${changed.map((each) => each.text).join("\n\n")}\n\nNothing was done yet. Follow the rules as they are now, then retry ${name}.`;
}

/**
 * The tools that Claude Code shows its model from the start. It keeps all others behind its tool search, where a model
 * must think of them first: one looked for a document with find and git clone (user test, 29 December 2026). Each call
 * to the model carries these, so they are few and short: the three that nearly every thread needs. The tools that make
 * and change artifacts are not among them, because their descriptions are long.
 */
const FROM_THE_START: ReadonlySet<string> = new Set(["search_pages", "add_request", "settle_request"]);
const SHOWN = { _meta: { "anthropic/alwaysLoad": true } } as const;

/** The tools of the agents of a workspace. `others`: it has another agent to hand work to, so that tool shows from the start too. */
export function workspaceTools(others = false): readonly McpTool[] {
  return [...BASE_TOOLS, ...THREAD_TOOLS, ASK_PERSON_TOOL, HAND_TO_AGENT_TOOL, ...GOAL_TOOLS, ...DESIGN_SYSTEM_TOOLS, ...CONTEXT_TOOLS].map((tool) =>
    FROM_THE_START.has(tool.name) || (others && tool === HAND_TO_AGENT_TOOL) ? { ...tool, ...SHOWN } : tool,
  );
}

/**
 * The workspace's pages, threads and jobs, served to the agents of that
 * workspace as an MCP server over HTTP. Each request carries the agent's own
 * secret; `authorise` checks it and says which workspace the agent is in.
 */
export async function registerWorkspaceMcp(
  app: RouteTable,
  items: WorkspaceItems,
  files: WorkspaceFiles,
  authorise: (agentId: string, secret: string | undefined, conversation: string | undefined) => WorkspaceCaller,
  /** The goal's tools, and what arrived for the agent while it worked. */
  notices: WorkspaceNotices,
  /** Each workspace's design systems. */
  designSystem: WorkspaceDesignSystem,
  /** The workspace's Context center. */
  context: ContextCenter,
  /** The person's requests in each thread. */
  threads: Threads,
): Promise<void> {
  await registerMcpServer(app, {
    path: "/agent/:agentId/workspace",
    name: WORKSPACE_CONNECTOR,
    title: "Catervas workspace pages, threads and jobs",
    instructions: workspaceInstructions(),
    tools: (caller) => workspaceTools(caller.others),
    removed: REMOVED_TOOLS,
    authorise,
    waits: new Set([ASK_PERSON_TOOL.name, HAND_TO_AGENT_TOOL.name, "delete_job", "save_code_review"]),
    call: async (caller, name, args) => {
      // A section, an outline or an older version is not a receipt for the current guide. A lesson waits for no guide: it
      // changes no code and no page, and an agent that is refused at the end of its work often gives the lesson up.
      if (caller.guideReads && !caller.inRun && (changesItem(name, args) ||
          /^(delete_|create_|update_|write_|comment_|save_|move_|rename_|report_|hand_to_agent|settle_request)/.test(name))) {
        const refused = requiredGuidesUnread(items, caller.groupId, caller.guideReads, name);
        if (refused !== null) throw new CatervasError(409, refused);
      }
      const readBefore = caller.guideReads && !caller.inRun && changesItem(name, args) ? guidesReadNow(items, caller.groupId, caller.guideReads) : null;
      const before = pageBefore(items, caller, name, args);
      if (name === "write_design_system" || name === "edit_artifact") {
        if (Array.isArray(args.items)) args = { ...args, items: await itemsFromFiles(args.section, args.items, caller.folder, (item) => designSystem.importsOf(caller.groupId, args.system ?? args.artifact, args.section, item)) };
        if (args.fields !== undefined) {
          args = { ...args, fields: await fieldsFromFiles(args.section, args.fields, caller.folder) };
          await designSystem.checkStyles(caller.groupId, args.system ?? args.artifact, args.fields);
        }
        await designSystem.ready(caller.groupId, null, null, args.items);
      }
      const result =
        name === ASK_PERSON_TOOL.name
          ? await callAskPerson(caller.askPerson, args)
          : name === HAND_TO_AGENT_TOOL.name
          ? await callHandToAgent(caller.handToAgent, args)
          : THREAD_TOOL_NAMES.has(name)
          ? callThreadTool(threads, caller, name, args)
          : CONTEXT_TOOL_NAMES.has(name)
          ? proposeContextChange(context, caller.groupId, caller.proposalOrigin ? await caller.proposalOrigin() : { refused: "This Catervas cannot tell where the call came from, so it cannot propose a context change." }, args)
          : name === "read_goal"
          ? notices.readGoal(caller)
          : name === "report_goal"
            ? notices.reportGoal(caller, { state: args.state, summary: args.summary })
            : name === "read_design_system"
              ? designSystem.forAgent(caller.groupId, { system: args.system, section: args.section, item: args.item })
              : name === "write_design_system"
                ? counted(() => designSystem.writeForAgent(caller.groupId, caller.agentName, args))
                : name === "comment_on_design_system"
                  ? designSystem.commentForAgent(caller.groupId, caller.agentName, args)
            : name === "read_workspace_overview"
              ? workspaceOverview({ ...overviewSources(items, caller.groupId, caller.book, () => notices.readGoal(caller), caller.unsettledThreads), projectContext: caller.projectContext, ...(caller.github && { github: caller.github }) }, caller)
              : await counted(() => callTool(items, files, caller, name, args, designSystem));
      if (name === "list_guides") {
        const gone = context.goneNames(caller.groupId);
        for (const guide of (result as { guides?: { id: string; goneFromCode?: string[] }[] }).guides ?? []) {
          const names = gone.get(guide.id);
          if (names) guide.goneFromCode = names.slice(0, 12);
        }
      }
      if ((name === "read_page" || name === "read_artifact") && caller.guideReads) {
        const read = result as Args;
        if (typeof read.id === "string" && typeof read.version === "number" && typeof read.markdown === "string" &&
            !read.section && !read.currentVersion && items.isGuide(read.id)) {
          caller.guideReads.set(read.id, read.version);
        }
      }
      if (name === "read_design_system" || name === "read_artifact") {
        const read = result as Args;
        const system = read.system as { id?: unknown } | undefined;
        if (typeof system?.id === "string") {
          const changed = await changedFiles(designSystem.fromFiles(caller.groupId, system.id, args), caller.folder);
          if (changed.length > 0) Object.assign(read, { changedInProject: changed, nextStep: [CHANGED_STEP, read.nextStep].filter(Boolean).join(" ") });
        }
      }
      if ((name === "write_design_system" || name === "edit_artifact") && args.section === "components" && Array.isArray(args.items)) {
        const wrote = result as Args;
        const system = wrote.system as { id?: unknown } | undefined;
        const left = typeof system?.id === "string" ? await componentsLeft(designSystem.componentFiles(caller.groupId, system.id), caller.folder) : [];
        if (left.length > 0) Object.assign(wrote, { componentsLeft: left, nextStep: [LEFT_STEP, wrote.nextStep].filter(Boolean).join(" ") });
      }
      // An agent that changed a guide it had read knows its text, so it need not read its own change.
      for (const [id, version] of readBefore ?? []) {
        if (items.pageVersionOf(caller.groupId, id)?.version === version + 1) caller.guideReads!.set(id, version + 1);
      }
      showChange(items, caller, name, args, result, before);
      // Whatever arrived for the agent while it was working comes with the answer, so that it need not wait for the reply to end.
      const arrived = notices.arrived(caller);
      if (arrived === "") return result;
      return `${typeof result === "string" ? result : JSON.stringify(result, null, 1)}${arrived}`;
    },
  });
}

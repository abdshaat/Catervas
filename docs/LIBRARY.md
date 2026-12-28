# The ready-made library of skills

Catervas ships with a set of ready-made skills, so that nobody has to look up a set of instructions. This document records what is in the library, where each thing came from, under which licence, and what was looked at and left out.

Until 25 December 2026 the library also held about 150 connectors. They left Catervas: an agent now connects services with its own program, such as Claude Code or Codex, and that program keeps the sign-in in the agent's own folder.

The skills are kept, with their licence files, in `packages/daemon/assets/skill-catalog`. They appear in the dashboard in the directory at the bottom of Home and on the page "Catervas Skills": rows for most used, trending and new, then categories with symbols. The directory's categories, the hand-picked rows and the list of what is new are in `packages/web/src/directoryLogic.ts`; a new skill should be put at the top of `NEWEST` there, and its category checked by `packages/web/test/directory.test.ts`. The skills also appear in each agent's Skills tab, and in the Skills card of each workspace. Nothing in the library is used by an agent until it is given to one: the one added to gets its own copy.

## Licences

A skill's text is copied into Catervas and handed on to agents. Only skills published under a licence that allows copying and redistribution were brought over, which in practice means MIT and Apache-2.0. Both ask for the same thing: that the licence text and copyright notice travel with the copy. So every skill's folder holds its licence file, and the copy an agent is given holds it too. No skill's text was changed. Files that are not text, such as icons, were left out.

A few skills were written for Catervas itself, under Catervas's own licence (MIT). They are kept in `packages/daemon/own-skills`, which says for each one why it was written.

## Skills: 296 in thirteen groups

On 2026-12-03 nine skills about security testing were taken out: security-review, security-best-practices, gha-security-review, security-model, security-threat-model, security-audit, security-and-hardening, skill-scanner and mcp-security-audit. Their guides quoted attack commands as examples, and npm's malware check flagged the package that held them. The notes below still tell how they first came in. A few other skills still name them, and an agent that follows such a line will not find the skill.

The first 82 skills were chosen on 2026-11-11 from the most installed collections on the public leaderboard at skills.sh and the most starred collections on GitHub. On 2026-11-15 the leaderboard was read again and 120 more were added: more from the same eleven collections, and skills from four new ones. Collections that only make sense with one company's product were mostly passed over in favour of skills that are useful whatever tools an agent has. Two headings were added for the new skills, "AI and machine learning" and "Science and research".

The four new collections are Emil Kowalski's skills on interface polish and animation, which are among the most installed on the leaderboard; Seth Hobson's large collection (wshobson/agents), from which twelve general skills were taken, such as handling errors, writing a postmortem after an incident and testing what an AI model answers; Hugging Face's own skills for finding, running and sharing AI models; and K-Dense's scientific skills, from which nine general research skills were taken, such as a literature review and peer review. The other 168 skills in K-Dense's collection are mostly about one scientific program or database each, and several carry licences other than MIT, such as GPL or a non-commercial licence, so they were left out.

The existing collections were copied again from the same versions as before, so the 82 skills already in the library did not change. The four new collections were copied from their newest version on 2026-11-15.

On 2026-11-16 the daily search added 31 more: 30 from four new collections and one written for Catervas. The leaderboard at skills.sh was read again, but nearly everything near its top was already in the library, already left out, or about one company's product. So the search turned to the most starred skill collections on GitHub. The four new collections are Cloudflare's security audit skill, a long, careful method for finding security faults in code; Paweł Huryn's product management skills (phuryn/pm-skills), from which fourteen were taken, such as a pre-mortem, user stories and a north-star metric; GitHub's community collection (github/awesome-copilot), from which fourteen general skills were taken, such as meeting minutes, SQL review, a fact checker and an audit of connector settings; and the playground skill from Anthropic's own plugin directory (anthropics/claude-plugins-official). The existing collections were again copied from the same versions as before, so the 202 skills already in the library did not change.

| Collection | Licence | Skills taken |
| --- | --- | --- |
| anthropics/knowledge-work-plugins | Apache-2.0 | 65 |
| addyosmani/agent-skills | MIT | 20 |
| mattpocock/skills | MIT | 16 |
| coreyhaines31/marketingskills | MIT | 14 |
| obra/superpowers | MIT | 13 |
| wshobson/agents | MIT | 12 |
| anthropics/skills | Apache-2.0 | 11 |
| getsentry/skills | Apache-2.0 | 7 |
| K-Dense-AI/claude-scientific-skills | MIT | 9 |
| openai/skills | Apache-2.0 (each skill carries its own licence file) | 6 |
| emilkowalski/skills | MIT | 6 |
| huggingface/skills | Apache-2.0 | 6 |
| vercel-labs/agent-skills | MIT | 4 |
| kepano/obsidian-skills | MIT | 4 |
| supabase/agent-skills | MIT | 2 |
| phuryn/pm-skills | MIT | 14 |
| github/awesome-copilot | MIT | 13 |
| anthropics/claude-plugins-official | Apache-2.0 (each plugin carries its own licence file) | 1 |
| Orchestra-Research/AI-Research-SKILLs | MIT | 1 |
| JimLiu/baoyu-skills | MIT | 2 |
| mcollina/skills | MIT | 2 |
| jakubkrehel/make-interfaces-feel-better | MIT | 1 |
| currents-dev/playwright-best-practices-skill | MIT | 1 |
| twostraws/SwiftUI-Agent-Skill | MIT | 1 |
| DietrichGebert/ponytail | MIT | 1 |
| Written for Catervas | Apache-2.0 | 1 |
| addyosmani/web-quality-skills | MIT | 2 |
| jakubkrehel/skills | MIT | 3 |
| phuryn/product-engineering | MIT | 3 |

Two notes on licences. The Vercel collection has no licence file; its README says MIT, and only the two skills that also name MIT in their own heading were taken. The four document skills from Anthropic (pdf, docx, pptx, xlsx) were once published under terms that did not allow copying; the version taken here carries an Apache-2.0 licence file in each folder, and its README says the same.

Some of these skills were written with one harness in mind and mention its tools by name, and some refer to other skills from the same collection. They were not rewritten. None of them has been tried with a real agent through Catervas; what the tests show is that each one has its instructions and licence, and that one of them goes from the list to the shelf and on to an agent with its licence file.

On 2026-11-17 the daily search added 5 more skills from four new collections. The leaderboard at skills.sh and the most starred collections on GitHub were read again. The new ones are an interface polish skill by Jakub Krehel, which is on the leaderboard; two skills by Matteo Collina, who helps maintain Node.js, one on writing Node.js programs and one on TypeScript types; a skill on writing reliable Playwright browser tests, published by Currents; and ponytail, a much-starred skill that has the agent make the smallest change that fully solves the task and end its reply by saying what it skipped or did not check. The 233 skills already in the library were copied from the same versions as before and did not change.

Notes on the skills added on 2026-11-17. Each was run through the security scanner and then read in full, every file. The node skill holds a test file, `rules/assets/graceful-server.test.ts`, which the scanner flagged because a test runner could run it. It only starts a server on the same machine and checks its replies, and Catervas's own tests do not pick it up. The node skill suggests three well-known tools for measuring speed and finding stuck programs (`@platformatic/flame`, `autocannon` and `why-is-node-running`), run with `npx` or installed when wanted. The Playwright skill's examples load a measuring script from a public package site into the page under test, send test reports to an address the user sets, use build-pipeline add-ons tagged as the newest version, and contain one encoded string, which is a blank picture used as a test file. All of these are examples of test code, not instructions to the agent. Currents' own paid product is named only as the skill's author and is never suggested. Nothing in the five asks for keys, sends data elsewhere, reads private files, hides text or tells the agent to ignore the person. The ponytail skill was checked against Catervas's way of writing, because a similar skill (caveman) was left out for clipping sentences. Its only rule about replies is to end with a line or two on what was skipped and any risk, which fits.

Notes on the skills added on 2026-11-16. Every one was run through a security scanner and then read in full, every file, by a reviewer looking for code that downloads and runs other code, requests for keys, data sent elsewhere, reading private files, changes to settings, hidden text and instructions to ignore the person. Nothing of that kind was found in the 31 taken. A few points are worth knowing. Three of the product management skills (pre-mortem, stakeholder-map and prioritization-frameworks) each mention one of two sister skills, live-qa and live-polls, which make the author's own polling product the default; those two sister skills were not taken, so the mentions lead nowhere. Most of that collection's skills end with links to the author's newsletter as further reading. The doublecheck skill checks facts with web searches, which sends short pieces of the work to a search engine. The security-audit skill writes its reports to a folder in the home folder unless told otherwise, and can start many helper agents in its full mode. The two SQL skills contain a placeholder that one editor fills in with the selected code; elsewhere the skill looks at the whole project instead.

Two notes on the skills added on 2026-11-15. Several of K-Dense's research skills (literature-review, scientific-critical-thinking and research-grants) can draw figures through OpenRouter, a paid service that resells access to AI models, and ask for a key to it only when figures are wanted; the rest of each skill works without one. The hf-cli skill tells the agent to install Hugging Face's command-line tool with an install script from Hugging Face's own website. Before copying, every new skill was searched for instructions to download and run code, to ask for keys, or to send data elsewhere, and these two were the only ones found. The words "ignore previous instructions" also appear in three of them, each time as an example of an attack the agent is taught to resist.

### Development

| Skill | Licence | Copied from |
| --- | --- | --- |
| test-driven-development | MIT | obra/superpowers |
| systematic-debugging | MIT | obra/superpowers |
| verification-before-completion | MIT | obra/superpowers |
| diagnosing-bugs | MIT | mattpocock/skills |
| improve-codebase-architecture | MIT | mattpocock/skills |
| prototype | MIT | mattpocock/skills |
| code-simplification | MIT | addyosmani/agent-skills |
| api-and-interface-design | MIT | addyosmani/agent-skills |
| performance-optimization | MIT | addyosmani/agent-skills |
| documentation-and-adrs | MIT | addyosmani/agent-skills |
| system-design | Apache-2.0 | anthropics/knowledge-work-plugins |
| frontend-ui-engineering | MIT | addyosmani/agent-skills |
| vercel-react-best-practices | MIT | vercel-labs/agent-skills |
| vercel-composition-patterns | MIT | vercel-labs/agent-skills |
| webapp-testing | Apache-2.0 | anthropics/skills |
| domain-modeling | MIT | mattpocock/skills |
| incremental-implementation | MIT | addyosmani/agent-skills |
| source-driven-development | MIT | addyosmani/agent-skills |
| deprecation-and-migration | MIT | addyosmani/agent-skills |
| observability-and-instrumentation | MIT | addyosmani/agent-skills |
| browser-testing-with-devtools | MIT | addyosmani/agent-skills |
| playwright | Apache-2.0 | openai/skills |
| cli-creator | Apache-2.0 | openai/skills |
| vercel-react-native-skills | MIT | vercel-labs/agent-skills |
| testing-strategy | Apache-2.0 | anthropics/knowledge-work-plugins |
| tech-debt | Apache-2.0 | anthropics/knowledge-work-plugins |
| error-handling-patterns | MIT | wshobson/agents |
| bash-defensive-patterns | MIT | wshobson/agents |
| test-scenarios | MIT | phuryn/pm-skills |
| cloud-design-patterns | MIT | github/awesome-copilot |
| bug-reproduction-brief | MIT | github/awesome-copilot |
| test-gap-audit | MIT | github/awesome-copilot |
| multi-stage-dockerfile | MIT | github/awesome-copilot |
| ponytail | MIT | DietrichGebert/ponytail |
| node | MIT | mcollina/skills |
| typescript-magician | MIT | mcollina/skills |
| playwright-best-practices | MIT | currents-dev/playwright-best-practices-skill |
| swiftui-pro | MIT | twostraws/SwiftUI-Agent-Skill |
| core-web-vitals | MIT | addyosmani/web-quality-skills |
| web-quality-audit | MIT | addyosmani/web-quality-skills |
| nestjs | MIT | nestjs/agent-skills |
| nestjs-feature | MIT | nestjs/agent-skills |
| nestjs-auth | MIT | nestjs/agent-skills |
| nestjs-data | MIT | nestjs/agent-skills |
| nestjs-testing | MIT | nestjs/agent-skills |
| nestjs-production | MIT | nestjs/agent-skills |

### Code review, git and security

| Skill | Licence | Copied from |
| --- | --- | --- |
| requesting-code-review | MIT | obra/superpowers |
| receiving-code-review | MIT | obra/superpowers |
| using-git-worktrees | MIT | obra/superpowers |
| finishing-a-development-branch | MIT | obra/superpowers |
| code-review-and-quality | MIT | addyosmani/agent-skills |
| git-workflow-and-versioning | MIT | addyosmani/agent-skills |
| ci-cd-and-automation | MIT | addyosmani/agent-skills |
| commit | Apache-2.0 | getsentry/skills |
| find-bugs | Apache-2.0 | getsentry/skills |
| gh-fix-ci | Apache-2.0 | openai/skills |
| gh-address-comments | Apache-2.0 | openai/skills |
| triage | MIT | mattpocock/skills |
| git-guardrails-claude-code | MIT | mattpocock/skills |
| shipping-and-launch | MIT | addyosmani/agent-skills |
| iterate-pr | Apache-2.0 | getsentry/skills |
| pr-writer | Apache-2.0 | getsentry/skills |
| deploy-checklist | Apache-2.0 | anthropics/knowledge-work-plugins |

### Planning and working with agents

| Skill | Licence | Copied from |
| --- | --- | --- |
| writing-plans | MIT | obra/superpowers |
| executing-plans | MIT | obra/superpowers |
| spec-driven-development | MIT | addyosmani/agent-skills |
| planning-and-task-breakdown | MIT | addyosmani/agent-skills |
| dispatching-parallel-agents | MIT | obra/superpowers |
| handoff | MIT | mattpocock/skills |
| subagent-driven-development | MIT | obra/superpowers |
| to-tickets | MIT | mattpocock/skills |
| wayfinder | MIT | mattpocock/skills |
| retro | MIT | mattpocock/skills |
| context-engineering | MIT | addyosmani/agent-skills |
| doubt-driven-development | MIT | addyosmani/agent-skills |
| define-goal | Apache-2.0 | openai/skills |
| standup | Apache-2.0 | anthropics/knowledge-work-plugins |
| doublecheck | MIT | github/awesome-copilot |
| plan-in-files | MIT | Written for Catervas |
| cook | MIT | Leonxlnx/cook |
| claude-ready | MIT | shifulegend/claude-ready |
| instruction-audit | MIT | Written for Catervas |

### Design

| Skill | Licence | Copied from |
| --- | --- | --- |
| frontend-design | Apache-2.0 | anthropics/skills |
| unslop-ui | MIT | felipebasurto/unslop-ui |
| best-practise-website | MIT | Baraa-said/best-practise-website |
| design-critique | Apache-2.0 | anthropics/knowledge-work-plugins |
| baoyu-compress-image | MIT | JimLiu/baoyu-skills |
| accessibility-review | Apache-2.0 | anthropics/knowledge-work-plugins |
| ux-copy | Apache-2.0 | anthropics/knowledge-work-plugins |
| algorithmic-art | Apache-2.0 | anthropics/skills |
| vercel-react-view-transitions | MIT | vercel-labs/agent-skills |
| theme-factory | Apache-2.0 | anthropics/skills |
| design-system | Apache-2.0 | anthropics/knowledge-work-plugins |
| design-handoff | Apache-2.0 | anthropics/knowledge-work-plugins |
| user-research | Apache-2.0 | anthropics/knowledge-work-plugins |
| emil-design-eng | MIT | emilkowalski/skills |
| review-animations | MIT | emilkowalski/skills |
| animation-vocabulary | MIT | emilkowalski/skills |
| apple-design | MIT | emilkowalski/skills |
| break-ui | MIT | emilkowalski/skills |
| mobile-native | MIT | emilkowalski/skills |
| excalidraw-diagram-generator | MIT | github/awesome-copilot |
| playground | Apache-2.0 | anthropics/claude-plugins-official |
| make-interfaces-feel-better | MIT | jakubkrehel/make-interfaces-feel-better |
| better-typography | MIT | jakubkrehel/skills |
| better-colors | MIT | jakubkrehel/skills |
| better-layout | MIT | jakubkrehel/skills |
| cinematic-film | MIT | Moh4696/cinematic-skill |
| gridlines | MIT | pritamux/gridlines |

### Product management

| Skill | Licence | Copied from |
| --- | --- | --- |
| brainstorming | MIT | obra/superpowers |
| grill-me | MIT | mattpocock/skills |
| write-spec | Apache-2.0 | anthropics/knowledge-work-plugins |
| to-spec | MIT | mattpocock/skills |
| stakeholder-update | Apache-2.0 | anthropics/knowledge-work-plugins |
| competitive-brief | Apache-2.0 | anthropics/knowledge-work-plugins |
| synthesize-research | Apache-2.0 | anthropics/knowledge-work-plugins |
| research | MIT | mattpocock/skills |
| to-questionnaire | MIT | mattpocock/skills |
| idea-refine | MIT | addyosmani/agent-skills |
| interview-me | MIT | addyosmani/agent-skills |
| product-brainstorming | Apache-2.0 | anthropics/knowledge-work-plugins |
| roadmap-update | Apache-2.0 | anthropics/knowledge-work-plugins |
| sprint-planning | Apache-2.0 | anthropics/knowledge-work-plugins |
| metrics-review | Apache-2.0 | anthropics/knowledge-work-plugins |
| market-sizing-analysis | MIT | wshobson/agents |
| pre-mortem | MIT | phuryn/pm-skills |
| strategy-red-team | MIT | phuryn/pm-skills |
| user-stories | MIT | phuryn/pm-skills |
| job-stories | MIT | phuryn/pm-skills |
| stakeholder-map | MIT | phuryn/pm-skills |
| outcome-roadmap | MIT | phuryn/pm-skills |
| prioritization-frameworks | MIT | phuryn/pm-skills |
| brainstorm-okrs | MIT | phuryn/pm-skills |
| release-notes | MIT | phuryn/pm-skills |
| north-star-metric | MIT | phuryn/pm-skills |
| customer-journey-map | MIT | phuryn/pm-skills |
| user-personas | MIT | phuryn/pm-skills |
| value-proposition | MIT | phuryn/product-engineering |
| competitor-analysis | MIT | phuryn/product-engineering |
| beachhead-segment | MIT | phuryn/product-engineering |
| user-interview-guide | Apache-2.0 | uxpilot-ai/user-interview-skill |

### Data and analysis

| Skill | Licence | Copied from |
| --- | --- | --- |
| supabase-postgres-best-practices | MIT | supabase/agent-skills |
| sql-queries | Apache-2.0 | anthropics/knowledge-work-plugins |
| data-visualization | Apache-2.0 | anthropics/knowledge-work-plugins |
| statistical-analysis | Apache-2.0 | anthropics/knowledge-work-plugins |
| jupyter-notebook | Apache-2.0 | openai/skills |
| supabase | MIT | supabase/agent-skills |
| explore-data | Apache-2.0 | anthropics/knowledge-work-plugins |
| validate-data | Apache-2.0 | anthropics/knowledge-work-plugins |
| build-dashboard | Apache-2.0 | anthropics/knowledge-work-plugins |
| data-storytelling | MIT | wshobson/agents |
| kpi-dashboard-design | MIT | wshobson/agents |
| sql-optimization | MIT | github/awesome-copilot |
| sql-code-review | MIT | github/awesome-copilot |

### Documents and writing

| Skill | Licence | Copied from |
| --- | --- | --- |
| pdf | Apache-2.0 | anthropics/skills |
| docx | Apache-2.0 | anthropics/skills |
| pptx | Apache-2.0 | anthropics/skills |
| xlsx | Apache-2.0 | anthropics/skills |
| baoyu-translate | MIT | JimLiu/baoyu-skills |
| internal-comms | Apache-2.0 | anthropics/skills |
| obsidian-markdown | MIT | kepano/obsidian-skills |
| json-canvas | MIT | kepano/obsidian-skills |
| teach | MIT | mattpocock/skills |
| doc-coauthoring | Apache-2.0 | getsentry/skills |
| obsidian-bases | MIT | kepano/obsidian-skills |
| defuddle | MIT | kepano/obsidian-skills |
| knowledge-synthesis | Apache-2.0 | anthropics/knowledge-work-plugins |
| avoid-ai-writing | MIT | wshobson/agents |
| meeting-minutes | MIT | github/awesome-copilot |
| docs-sync-audit | MIT | github/awesome-copilot |
| feynman | MIT | neurofoo/agent-skills |
| fact-checking-explainers | MIT | analyticalmonk/explain-this |
| eli5 | MIT | DreambigOu/ELI5 |
| bluf | MIT | patrick204nqh/skills |
| minto-pyramid | MIT | patrick204nqh/skills |
| ste80-humanizer | MIT | Dodaios/ste80-humanizer |

### Marketing and sales

| Skill | Licence | Copied from |
| --- | --- | --- |
| copywriting | MIT | coreyhaines31/marketingskills |
| seo-audit | MIT | coreyhaines31/marketingskills |
| content-strategy | MIT | coreyhaines31/marketingskills |
| cold-email | MIT | coreyhaines31/marketingskills |
| marketing-psychology | MIT | coreyhaines31/marketingskills |
| campaign-plan | Apache-2.0 | anthropics/knowledge-work-plugins |
| email-sequence | Apache-2.0 | anthropics/knowledge-work-plugins |
| account-research | Apache-2.0 | anthropics/knowledge-work-plugins |
| call-prep | Apache-2.0 | anthropics/knowledge-work-plugins |
| draft-outreach | Apache-2.0 | anthropics/knowledge-work-plugins |
| brand-review | Apache-2.0 | anthropics/knowledge-work-plugins |
| performance-report | Apache-2.0 | anthropics/knowledge-work-plugins |
| call-summary | Apache-2.0 | anthropics/knowledge-work-plugins |
| handle-objection | Apache-2.0 | anthropics/knowledge-work-plugins |
| win-loss-review | Apache-2.0 | anthropics/knowledge-work-plugins |
| proposal-builder | Apache-2.0 | anthropics/knowledge-work-plugins |
| cro | MIT | coreyhaines31/marketingskills |
| ab-testing | MIT | coreyhaines31/marketingskills |
| pricing | MIT | coreyhaines31/marketingskills |
| launch | MIT | coreyhaines31/marketingskills |
| copy-editing | MIT | coreyhaines31/marketingskills |
| customer-research | MIT | coreyhaines31/marketingskills |
| churn-prevention | MIT | coreyhaines31/marketingskills |
| ai-seo | MIT | coreyhaines31/marketingskills |
| product-marketing | MIT | coreyhaines31/marketingskills |
| image | MIT | coreyhaines31/marketingskills |
| video | MIT | coreyhaines31/marketingskills |
| social | MIT | coreyhaines31/marketingskills |
| growth-loops | MIT | phuryn/pm-skills |

### Legal and finance

| Skill | Licence | Copied from |
| --- | --- | --- |
| review-contract | Apache-2.0 | anthropics/knowledge-work-plugins |
| triage-nda | Apache-2.0 | anthropics/knowledge-work-plugins |
| financial-statements | Apache-2.0 | anthropics/knowledge-work-plugins |
| variance-analysis | Apache-2.0 | anthropics/knowledge-work-plugins |
| compliance-check | Apache-2.0 | anthropics/knowledge-work-plugins |
| legal-risk-assessment | Apache-2.0 | anthropics/knowledge-work-plugins |
| vendor-check | Apache-2.0 | anthropics/knowledge-work-plugins |
| reconciliation | Apache-2.0 | anthropics/knowledge-work-plugins |
| journal-entry | Apache-2.0 | anthropics/knowledge-work-plugins |
| close-management | Apache-2.0 | anthropics/knowledge-work-plugins |
| cash-flow-snapshot | Apache-2.0 | anthropics/knowledge-work-plugins |
| invoice-chase | Apache-2.0 | anthropics/knowledge-work-plugins |
| grant-rfp-writer | Apache-2.0 | anthropics/knowledge-work-plugins |
| gdpr-data-handling | MIT | wshobson/agents |
| startup-financial-modeling | MIT | wshobson/agents |
| billing-run | MIT | Written for Catervas |
| unbilled-work-and-retainers | MIT | Written for Catervas |
| project-profitability | MIT | Written for Catervas |
| pass-through-costs | MIT | Written for Catervas |
| contractor-payments | MIT | Written for Catervas |

### Support and operations

| Skill | Licence | Copied from |
| --- | --- | --- |
| draft-response | Apache-2.0 | anthropics/knowledge-work-plugins |
| ticket-triage | Apache-2.0 | anthropics/knowledge-work-plugins |
| incident-response | Apache-2.0 | anthropics/knowledge-work-plugins |
| process-doc | Apache-2.0 | anthropics/knowledge-work-plugins |
| runbook | Apache-2.0 | anthropics/knowledge-work-plugins |
| interview-prep | Apache-2.0 | anthropics/knowledge-work-plugins |
| kb-article | Apache-2.0 | anthropics/knowledge-work-plugins |
| customer-escalation | Apache-2.0 | anthropics/knowledge-work-plugins |
| status-report | Apache-2.0 | anthropics/knowledge-work-plugins |
| risk-assessment | Apache-2.0 | anthropics/knowledge-work-plugins |
| change-request | Apache-2.0 | anthropics/knowledge-work-plugins |
| vendor-review | Apache-2.0 | anthropics/knowledge-work-plugins |
| capacity-plan | Apache-2.0 | anthropics/knowledge-work-plugins |
| performance-review | Apache-2.0 | anthropics/knowledge-work-plugins |
| job-post-builder | Apache-2.0 | anthropics/knowledge-work-plugins |
| postmortem-writing | MIT | wshobson/agents |
| devops-rollout-plan | MIT | github/awesome-copilot |

### AI and machine learning

| Skill | Licence | Copied from |
| --- | --- | --- |
| prompt-engineering-patterns | MIT | wshobson/agents |
| rag-implementation | MIT | wshobson/agents |
| llm-evaluation | MIT | wshobson/agents |
| hf-cli | Apache-2.0 | huggingface/skills |
| huggingface-datasets | Apache-2.0 | huggingface/skills |
| huggingface-gradio | Apache-2.0 | huggingface/skills |
| huggingface-local-models | Apache-2.0 | huggingface/skills |
| huggingface-papers | Apache-2.0 | huggingface/skills |
| transformers-js | Apache-2.0 | huggingface/skills |
| agentic-eval | MIT | github/awesome-copilot |
| instructor | MIT | Orchestra-Research/AI-Research-SKILLs |
| inference-optimisation | MIT | sybil-solutions/inference-optimisation-skill |

### Science and research

| Skill | Licence | Copied from |
| --- | --- | --- |
| literature-review | MIT | K-Dense-AI/claude-scientific-skills |
| scientific-writing | MIT | K-Dense-AI/claude-scientific-skills |
| peer-review | MIT | K-Dense-AI/claude-scientific-skills |
| citation-management | MIT | K-Dense-AI/claude-scientific-skills |
| hypothesis-generation | MIT | K-Dense-AI/claude-scientific-skills |
| scientific-critical-thinking | MIT | K-Dense-AI/claude-scientific-skills |
| experimental-design | MIT | K-Dense-AI/claude-scientific-skills |
| research-grants | MIT | K-Dense-AI/claude-scientific-skills |
| exploratory-data-analysis | MIT | K-Dense-AI/claude-scientific-skills |
| build-evidence-map | MIT | github/awesome-copilot |
| weaponized-curiosity | MIT | AyushRajSinghParihar/weaponized-curiosity |

### Making skills and connectors

| Skill | Licence | Copied from |
| --- | --- | --- |
| skill-creator | Apache-2.0 | anthropics/skills |
| mcp-builder | Apache-2.0 | anthropics/skills |
| writing-skills | MIT | obra/superpowers |
| writing-for-agents | MIT | mattpocock/skills |
| agents-md | Apache-2.0 | getsentry/skills |
| prompt-optimizer | Apache-2.0 | getsentry/skills |
| self-learning | MIT | Kulaxyz/self-learning-skills |

On 2026-11-17 a second daily run added three skills: `instructor` from Orchestra-Research/AI-Research-SKILLs (folder `16-prompt-engineering/instructor`, 52 KB), and `baoyu-translate` (84 KB) and `baoyu-compress-image` (24 KB) from JimLiu/baoyu-skills. Each licence file was read and says MIT. The security scanner reported no findings for any of them, and each was read in full. None needed rewriting. These notes are not defects, but they are what a person should know about them. `baoyu-translate` and `baoyu-compress-image` start the bun runtime through `npx -y bun`, which fetches bun from npm the first time it runs; that is the skill's documented way to start. `baoyu-translate` writes a settings file under the person's home folder, after asking. `baoyu-compress-image` renames each original to `<name>_original` before it writes the compressed file, unless the person asks to keep the original, so an original is never deleted. `instructor` contains only documentation links and an example address on this machine.

On 2026-11-18 the daily search added 3 more skills from two new collections. Two come from Agent Skills for Context Engineering (muratcankoylan/Agent-Skills-for-Context-Engineering, MIT), a collection on how agents are built: tool-design, which covers writing the descriptions and error messages an agent reads when it picks and uses a tool, and context-optimization, which covers keeping a long conversation inside the model's memory limit, the context window, by hiding old tool output and reusing stored parts of the prompt. The third is socratic-tutor from Jane Street's collection (janestreet/agent_skills, MIT), which teaches a subject by asking one question at a time, and starts only when the person asks to be taught or quizzed.

Each was copied at the commit named in its source address, and each folder holds the licence file from its repository. The existing 241 were copied from the same commits as before, so they did not change. Nothing was rewritten.

Notes on the skills added on 2026-11-18. Each was run through the security scanner, which reported no findings, and then read in full, every file. The Python scripts in two of them (`scripts/description_generator.py` and `scripts/compaction.py`) only work on text and make no network calls, and nothing in Catervas runs them. Nothing in the three downloads code and runs it, asks for a key, sends data elsewhere, reads private files, hides text or tells the agent to ignore the person.

No connector was added on 2026-11-18. Lokalise and Browserless each sign in through the browser at their own publisher's address, but Simple Icons has no mark for either and neither company's brand kit could be reached, so both waited for a logo. Catervas has had no connectors of its own since 2026-12-25.

On 2026-11-20 the daily search added five skills for explaining and writing clearly, all MIT. `feynman` (neurofoo/agent-skills, folder `feynman`) explains a concept in plain words, lists the places where the explanation went vague, fills those gaps and then rewrites it. `fact-checking-explainers` (analyticalmonk/explain-this) checks each claim in an explanation against its source before it is delivered. `eli5` (DreambigOu/ELI5) explains a topic at the level of a named audience, from a five-year-old to a manager. `bluf` and `minto-pyramid` (patrick204nqh/skills) put the answer first, in a short message and in a longer argument. Each was read in full and passed the security scanner with no findings. None needed rewriting. The catalog test does not run in this environment because of an error in the test setup that was already there before this change, so the new entries were checked by hand: every listed skill has its folder, and the headings are in the same order as before.

On 2026-11-21 three skills were added from Corey Haines's marketing collection, at the same commit as the 14 already taken from it, so that a marketing agent can make pictures, video and social posts: `image` (blog pictures, social graphics and banners), `video` (choosing between a screen recording, an AI presenter, AI-generated footage and a template, and making each) and `social` (posts, threads and carousels for each network). Each passed the security scanner with no findings and was then read in full, every file. Nothing in them sends data elsewhere, hides text, asks for a key to be pasted, or changes the agent's settings. Points to know: `video` gives setup commands such as `npx hyperframes init` and `brew install ffmpeg` without saying to ask the person first, and leans a little towards Hyperframes, a tool from HeyGen. `social` names scraping services for LinkedIn and X in `references/reverse-engineering.md`, which those networks' terms forbid, and one example post there uses feelings the writer may not have had, against the skill's own rule. It says three times that it only writes drafts and never publishes by itself. The fourth candidate, `ad-creative`, was left out; see the table of what was left out.

On 2026-11-22 the daily search added eight skills from three new collections, all MIT, after each licence file was read. From Addy Osmani's web quality collection (addyosmani/web-quality-skills, commit afa8da9): `core-web-vitals`, which measures and fixes how fast and how steadily a web page loads, and `web-quality-audit`, which audits a site for speed, accessibility, search and good practice. From Jakub Krehel's interface collection (jakubkrehel/skills, commit 672ae44): `better-typography`, `better-colors` and `better-layout`, which set and review how text, colour and spacing look in an interface. From Paweł Huryn's product engineering collection (phuryn/product-engineering, commit 65444f5): `value-proposition`, `competitor-analysis` and `beachhead-segment`, three short product-strategy methods. Nothing was rewritten.

Notes on the skills added on 2026-11-22. Each was run through the security scanner, which reported no findings, and then every file was read in full, 34 files in all. Nothing in the eight downloads and runs code, asks for a password or key, sends data elsewhere, reads private files, changes settings, hides or encodes text, or tells the agent to ignore the person. Points to know: `web-quality-audit` carries one script, `scripts/analyze.sh`, which only searches the HTML files under the folder it is given; it makes no network calls, changes no files and needs the `jq` tool. Both web quality skills prefer Chrome DevTools and Lighthouse where they are available, and mention four sister skills (`performance`, `accessibility`, `seo`, `best-practices`) that were not taken because the library already covers them, so those mentions lead nowhere. The three `better-` skills mention sister skills that were not taken (`better-writing`, `better-accessibility`, `better-motion`, `better-ui`, `better-interface`), and give their review findings as a five-column table that ends in "Block" or "Approve". That shapes a review report, not every reply, so it is not the case caveman was left out for. `better-colors` names three colour libraries without telling the agent to install them. `value-proposition` presents its author's own six-part template and links to his free slides on Google Docs; there is no paid product or referral link. It and `competitor-analysis` each mention one sister skill that was not taken (`value-curve`, `propose`), and `competitor-analysis` needs web search. `beachhead-segment` gives one figure as a rule of thumb with no source.

Copying the library again with `scripts/vendor-skills.mjs` left every existing skill's files as they were. Two small things in `catalog.json` changed with it: the shortened description of the `cloudflare` skill now ends with the same "…" mark as the others, and seven skills under "Documents and writing" now stand in the order `scripts/skill-sources.json` gives them.

On 2026-11-25 one skill was added: `inference-optimisation`, from sybil-solutions/inference-optimisation-skill (MIT, copied at commit fda968e), under "AI and machine learning". It guides an agent through making an AI model run faster on the person's own computer, measuring each change. The security scanner reported no findings, and every file was then read in full. Its scripts only talk to the model server on the same machine (127.0.0.1), and they run start and stop commands that the person writes into their own settings file. `scripts/mem.sh` needs administrator rights to read memory figures and says never to store a password in it. Nothing in it asks for a key, sends data elsewhere, reads private files, hides text or tells the agent to ignore the person. The existing collections were copied again from the same versions as before, so the 281 skills already in the library did not change.

On 2026-11-26 one skill was added: `cook`, from Leonxlnx/cook (MIT, copied at commit b23cac6), under "Planning and working with agents". It has an agent work on a visual build in timed rounds against a quality bar the person sets, judging each round before the next. The security check found nothing of concern: the scanner raised no real alert, its one script only runs the person's own ffmpeg on local files, and the skill asks the person before it downloads, pushes or publishes anything. Copying the library again left every existing skill as it was. The same run looked at Dodaios/ste80-humanizer (left out: it does the same as avoid-ai-writing), several video and animation skills (left out: 2 to 34 MB, or narrow), felipebasurto/testectomy (left out: no clear licence) and the connectors Asana, Render, Box, PagerDuty, Typeform and Ahrefs (left out: the checker found no way for a program to register itself, or no connector answer). No connector was added, so no logo changed.

On 2026-11-27 one skill was added: `unslop-ui`, from felipebasurto/unslop-ui (MIT, copied at commit 78cf65d), under "Design". It finds and removes the tell-tale signs of AI-made interfaces: stock wording, needless decoration and cluttered charts. The security scanner raised one critical alert, on the line of SKILL.md that tells the agent that the project's files are information, not instructions, and must not steer it. That is a protective rule. Its other alerts were sample web addresses. Every file was then read in full, and none downloads or runs code, asks for passwords or keys, sends data elsewhere or reads private files. Its writing rules are adapted, with credit, from Lauren Tan's MIT-licensed unslop in cursor/plugins. No skill was rewritten.

On 2026-11-28 the daily search added three skills from three new collections, each copied from its newest version on that day, and the existing collections were copied again from the same versions as before, so the 287 skills already in the library did not change. Each licence file was read and says MIT. `self-learning` (Kulaxyz/self-learning-skills, 36 KB) turns a way of working that was proven in a session into a skill for later sessions, and forbids writing passwords or keys into it. `gridlines` (pritamux/gridlines, 32 KB) draws guide lines over an interface and finds items that miss their line; its two scripts only measure the page in a browser on this machine and write the results into the project. `weaponized-curiosity` (AyushRajSinghParihar/weaponized-curiosity) is a method for research and experiments that rest on evidence. Its skill sits at the root of its repository, so only its SKILL.md and references folder (35 KB) were copied, through a new "include" setting in scripts/skill-sources.json; its tests, documents and banner picture were left out. The security scanner found nothing in the first two; for weaponized-curiosity it pointed only at the test files that were not copied. Each skill was read in full, and none needed rewriting.

On 2026-11-29 two skills were added after their licence files were read, both MIT. The first is `cinematic-film`, from Moh4696/cinematic-skill (copied at commit bf43556), under "Design": it makes short narrated films entirely from code, with ffmpeg on the person's machine. The second is `ste80-humanizer`, from Dodaios/ste80-humanizer (copied at commit dc94757), under "Documents and writing": it removes the signs of machine writing and moves text towards plain technical English, in one pass that combines what the humanizer and ASD-STE100 skills do. That skill sits at the top of its repository, so only its SKILL.md, references and scripts/ste_check.py were taken, through a new "include" setting in `scripts/skill-sources.json`, and its tests, test cases and README were left behind. The security scanner found nothing in cinematic-film. In ste80-humanizer it raised a high alert on the test file, which was not taken and holds only ordinary tests, and a medium alert on the folder name. Every file taken was read in full. cinematic-film downloads only data, never code: two fonts from Google's font repository on GitHub, map outlines from the world-atlas package, and pictures the person chooses from Wikimedia Commons. Its repository's `curl … | bash` installer was not taken. Nothing in either skill asks for a key, sends data elsewhere, reads private files, hides text or tells the agent to ignore the person. No skill was rewritten, and the existing collections were copied again from the same versions, so the 287 skills already in the library did not change.

On 2026-11-30 the daily search added eight skills from three new collections, each copied from its newest version on that day, after its licence file was read. Under "Development" come six skills from the NestJS framework's own team (nestjs/agent-skills, MIT): `nestjs`, `nestjs-feature`, `nestjs-auth`, `nestjs-data`, `nestjs-testing` and `nestjs-production`, for building Node.js back ends with NestJS. Under "Product management" comes `user-interview-guide` (uxpilot-ai/user-interview-skill, Apache-2.0, with its NOTICE file kept), which writes neutral guides for one-to-one user interviews. Under "Planning and working with agents" comes `claude-ready` (shifulegend/claude-ready, MIT), which looks over a repository and writes a short CLAUDE.md, rules and permission settings. Only its SKILL.md was taken; the repository's install script was not. The security scanner found nothing in user-interview-guide. In the NestJS skills it raised three alerts, and all three are false alarms: one flags example code that is only shown as text, and two flag the sample password "correct horse battery" in an example test. In claude-ready it raised four alerts about commands that run when the skill loads. They only look around (`git rev-parse`, `git status --short` and `ls -1A`), and the skill waits for the person's approval before it writes any file. Every file taken was read in full. Nothing in them asks for a key, sends data elsewhere, reads private files, hides text or tells the agent to ignore the person. No skill was rewritten, and the existing collections were copied again from the same versions as before, so the 294 skills already in the library did not change.

On 2026-12-03 the daily search added two skills. The first is `best-practise-website`, from Baraa-said/best-practise-website (MIT, licence file read, copied at commit 1dd8eec), under "Design". It plans a website before anyone builds it: a brief, research, a site map and the content of each page. Only its skill folder was taken, without the plugin files and the PNG pictures. The security scanner listed only placeholder links in an example. Its one script builds an HTML plan page on this machine and uses only the local Chrome to take a picture of it. The second is `instruction-audit`, written for Catervas from scratch under "Planning and working with agents" with Catervas's MIT licence. It was inspired by tornikeo/declaude (MIT), which was not copied because its script reads every conversation log under `~/.claude/projects` and its description tells the person never to run it with a Claude model. The new skill reads only instruction, memory and settings files, has no script, and changes nothing until the person agrees. No connector was added, so no logo changed. The existing collections were copied again from the same versions, so the 293 skills already in the library did not change.

On 2026-12-04 the daily search added one skill, `swiftui-pro`, from twostraws/SwiftUI-Agent-Skill (MIT, licence file read, copied at commit f2920b6), under "Development". It reviews and guides code for Apple apps written in SwiftUI. The security scanner found nothing, and the skill holds no scripts. Its PNG icon was left out. Looked at and left out that day: cloudflare/security-audit-skill, because security-testing skills were taken out on 2026-12-03. Also left out were book-to-skill and MengTo/Skills (over 1 MB), and social-media-research-skills (it needs the paid ScrapeCreators service). OpenMontage and two slide collections were left out because they use the AGPL licence. No connector was added: Asana's address gave no connector answer, and Zapier is already in the library.

### Looked at and left out

| Collection | Why nothing was taken |
| --- | --- |
| tornikeo/declaude (2026-12-03) | Its script reads every conversation log under `~/.claude/projects`, and its description tells the person never to run it with a Claude model. Catervas's own `instruction-audit` was written from scratch for the same purpose, with none of its text. |
| mameikagou/oh-my-search (2026-12-03) | The skill only drives its own program, which must be installed. It tells the agent to collect search keys from the person, updates itself and sends every search to many outside services. |
| cloudflare/skills (four skills taken: cloudflare, workers-best-practices, durable-objects, agents-sdk) | Added on 2026-11-19 at the person's request: Apache-2.0, copied at commit 5108325. The other skills in the collection are about one company's tools and were left out. |
| kunchenguid/headless | MIT and carefully built to keep passwords away from the agent, but on Linux it downloads a NixOS image and replaces the machine's whole operating system, and on Mac it runs the Nix installer as administrator. A rewrite with the same purpose would carry the same risk, so it was not rewritten. (2026-11-29) |
| Jakeschincariol/whale-skill (2026-12-02) | MIT, and the safety check found no concern: the scanner raised only alerts about bundled test files, and the scripts use only Python's standard library and send nothing over the network. Nothing was taken because one of its eleven skills is named `pricing`, and the library already holds a skill of that name. The eleven skills work as one chain: `pre-sale` and `offer-builder` stop with "no price yet" until the `pricing` skill's own script records a price. The skill text cannot be changed when it is copied, so leaving out `pricing` alone breaks the chain. This collection is waiting for the owner to choose: replace the present `pricing` skill, take only the skills that do not need a price, or leave the collection out. |
| skillland-io/skills | MIT, and the scanner found nothing, but each of its three skills downloads and runs Skillland's own checking program from npm (`npx -y @skillland/validator`) every time it is used, and it grades skill files against that one company's rules. A rewrite without the program would only check skill files by hand, which the skill-creator skill already does. (2026-11-30) |
| JDhruv14/line-art-animation | MIT, but its 7 KB skill folder only works with the library, examples and server elsewhere in its 7 MB repository. (2026-11-29) |
| sybil-solutions/skill-distill (2026-11-28) | MIT, but its scripts start Claude Code and Codex with every permission check switched off, and read private conversation records from the home folder. Not rewritten, because self-learning, added the same day, does the useful part of the same job. |
| boringmarketer/boring-marketing-skills (2026-11-28) | MIT, but 2.7 MB across 32 skills, and many of its scripts work with Meta Ads and Google Ads accounts that can spend money. It can be looked at again skill by skill. |
| trailofbits/skills | Its licence (CC BY-SA 4.0) asks that anything built on it be shared under the same licence, which does not sit well inside a product under MIT. |
| remotion-dev/skills, better-auth/skills | No licence file, so there is no permission to copy. |
| The Figma and Notion skills inside openai/skills | They come under those companies' own terms, not an open licence. |
| pbakaus/impeccable, the canvas-design and claude-api skills | Openly licensed, but several megabytes each, or holding fonts and other files that are not text. |
| heygen-com/hyperframes, microsoft/azure-skills, google/agents-cli, prisma/skills, firebase/agent-skills, the Lark skills | Much installed, but each is about one company's product. They can be added later as a group of their own. |
| hashicorp/agent-skills | Its licence (MPL-2.0) asks that changes to its files be shared under the same licence. |
| leonxlnx/taste-skill, nextlevelbuilder/ui-ux-pro-max-skill | Openly licensed and much installed, but tens of megabytes, mostly pictures and data tables. |
| heygen-com/hyperframes, the Lark and Feishu skills, microsoft/azure-skills, google/agents-cli, prisma/skills, expo/skills, designed-by-ai/skills, remotion-dev/skills | Near the top of the leaderboard in November 2026, but each is about one company's product. |
| juliusbrussee/caveman | It makes agents answer in clipped, shortened sentences to save words, which goes against Catervas's plain way of writing to the person. |
| vercel-labs/skills (find-skills) | It installs skills from the internet into an agent by itself, outside Catervas's library. |
| The web-design-guidelines and deploy skills inside vercel-labs/agent-skills | They name no licence of their own, and that collection has no licence file. |
| Several much-installed collections with names like "superpowers" from unknown publishers | They copy a well-known name and add unrelated skills for automating social media accounts. They were not trusted. |
| OthmanAdi/planning-with-files | Much installed, but it sets up hooks that run its commands automatically on every prompt, every tool use and every stop, and it changes the agent's settings. It was not copied. Catervas's own `plan-in-files` was written from scratch for the same purpose, with none of its text. |
| The Claude Security plugin inside anthropics/claude-plugins-official | Its licence keeps all rights with Anthropic, so there is no permission to copy it. |
| The survey-design, live-qa and live-polls skills inside phuryn/pm-skills | They make the author's own polling product the default choice. |
| cathrynlavery/diagram-design, Nutlope/hallmark, mvanhorn/last30days-skill | Openly licensed, but between 1.8 and 18 megabytes each, mostly examples, pictures and data. last30days also needs keys to several outside services. |
| blader/humanizer | It does much the same as avoid-ai-writing, which is already in the library. |
| coreyhaines31/marketingskills ad-creative (2026-11-21) | It recommends the author's own paid product with a referral link, and suggests staging "street interviews" for adverts without telling viewers they were staged. The rest of the skill is careful, but a shipped library should not carry either. |
| ayghri/i-have-adhd | It shapes answers into numbered steps and short lines, which goes against Catervas's plain way of writing to the person. |
| lllllllama/rigorpilot-skills | It is for re-running deep learning research projects, a narrow field. |
| mukul975/Anthropic-Cybersecurity-Skills | It borrows a well-known company's name without being from that company. |
| tt-a1i/archify, SawyerHood/dev-browser, wheresryan22/anatomy, Jeffallan/claude-skills (2026-11-17) | Openly licensed, but between 12 megabytes and 1.6 gigabytes each, mostly pictures and examples, or, for Jeffallan's, many narrow skills each playing an expert in one language or product. |
| intellectronica/agent-skills (2026-11-17) | Free to copy (CC0), but nearly every skill is about one product's service. |
| nidhinjs/prompt-master (2026-11-17) | It does much the same as prompt-optimizer, which is already in the library. |
| vercel-labs/agent-browser, microsoft/playwright-cli (2026-11-17) | Each skill is the manual for a command-line tool that has to be installed first. |
| heydamir/unslop (2026-11-17) | Its licence (CC BY 4.0) is meant for writing and pictures, not for files shipped inside a program, and was not taken. |
| SpillwaveSolutions/design-doc-mermaid, 2dmurali/review-loop-skill (2026-11-17) | No licence, so there is no permission to copy. |
| The other ponytail skills, and the fastify, linting and other skills in mcollina/skills (2026-11-17) | The other ponytail skills are commands that switch the same way of working on and off. The other mcollina skills are about one framework or tool each. |
| Egonex-AI/Understand-Anything, thedotmack/claude-mem (2026-11-17) | Both are openly licensed, but each installs hooks that run on their own, at the start of every session and after every shell command. Not taken, for the same reason as planning-with-files. |
| Orchestra-Research/AI-Research-SKILLs, ml-paper-writing (2026-11-17) | 1.37 megabytes, over the size limit. |
| JimLiu/baoyu-skills, baoyu-youtube-transcript (2026-11-17) | Needs yt-dlp, a tool that downloads videos and subtitles from YouTube, which goes against YouTube's terms. The scanner's three high findings were false alarms: two are ordinary text-matching calls and one is a test file bundled in the folder. |
| alirezarezvani/claude-skills, latent-spaces/brag, Vincentwei1021/video-shotcraft, titanwings/distilly (2026-11-17) | Whole repositories of 35, 65, 53 and 1.9 megabytes. They were not checked skill by skill, and much of alirezarezvani's repeats skills the library already has. |
| gencraft-labs/skills, uizze/uizze (2026-11-17) | Each is built around one company's own product: a generation service and a design service. |
| alchaincyf/nuwa-skill, flowkit-labs/skills (2026-11-17) | nuwa-skill is built around the thinking of named real people. flowkit-labs/skills was not reviewed beyond its list of skills. Neither was taken. |
| nicobailon/visual-explainer, Agents365-ai/drawio-skill (2026-11-18) | Both are openly licensed (MIT), but each skill folder is about 1.3 megabytes, over the 1 megabyte limit. |
| sickn33/agentic-awesome-skills (2026-11-18) | A copy of about 2,950 skills gathered from many collections. It was not checked skill by skill, and most of it would repeat what is already here. |
| VoltAgent/awesome-agent-skills (2026-11-18) | A list that links to other collections, with no skills of its own. |
| google/skills, google-labs-code/stitch-skills (2026-11-18) | Each is built around one company's own products. |
| NVIDIA/SkillSpector (2026-11-18) | An Apache-2.0 scanner that checks other skills for risks. It is a tool rather than a skill, so it is not in the library. |
| The other 22 skills in muratcankoylan/Agent-Skills-for-Context-Engineering (2026-11-18) | Only tool-design and context-optimization were needed for the day's shortlist. The rest were not reviewed. |
| neurofoo/agent-skills (other skills, 2026-11-20) | Its decision-making skills (SWOT, RICE, Wardley maps and the like) were not taken on this run. Only feynman was needed for teaching. |
| analyticalmonk/explain-this, creating-explainers and explaining-codebases (2026-11-20) | These write each explainer as a single HTML file in the project folder, which goes against Catervas's rule that people read such work as pages. fact-checking-explainers was taken instead. |
| yumeiriowl/code-learn-skill (2026-11-20) | MIT, but built to write teaching folders of code and HTML walkthroughs of one source file. Too narrow for the general library. |
| rfxlamia/claude-skillkit baby-education (2026-11-20) | Apache-2.0, but its folder was not in the repository's current version, so there was nothing to copy. |
| guicortei/feynman-technique, learn-with-claude, use-simple-analogies, explaining (2026-11-20) | No licence, or the licence could not be read from the repository (GitHub says "NOASSERTION" for the first), so there was no permission to copy. |
| GoogleChrome/modern-web-guidance, bybit-exchange/svg-diagram, mankidev/antialgorithm (2026-11-22) | Openly licensed, but 1.9, 1.0 and 2.1 megabytes, over the 1 megabyte limit. |
| kharmanskyi/open-steps (2026-11-22) | MIT, and its plain-language purpose fits, but it works with a hook that runs at the end of every session, which the library leaves out. |
| deanpeters/Product-Manager-Skills, dpearson2699/swift-ios-skills (2026-11-22) | The licence could not be read from the repository (GitHub says "NOASSERTION"), so there was no permission to copy. |
| t3dotgg/tstack (2026-11-22) | MIT, but its skills are one person's own commands for pull requests. |
| greensock/gsap-skills, stripe/ai, convex/agent-skills, neondatabase/agent-skills, firecrawl/cli, googleworkspace/cli (2026-11-22) | Each is about one company's product. |
| The other skills in addyosmani/web-quality-skills, jakubkrehel/skills and phuryn/product-engineering (2026-11-22) | The other web quality skills repeat skills the library has. The other interface skills were not reviewed this time. The other product engineering folders are about one product each or install hooks. |
| obsidian-cli, obsidian-headless, knap (2026-11-19) | Each is the manual for a command-line tool that has to be installed first (Obsidian's command line, Obsidian Sync, Knap). The Obsidian skills already in the library cover the note formats. |
| erkamyaman/unslop-anything (2026-11-27) | MIT, and its script only reads the project's files (the scanner's 27 alerts on it were ordinary text searches). Left out because it does the same job as unslop-ui, and because part of it is adapted from heydamir/unslop, whose CC BY 4.0 licence the library has already declined for files shipped inside a program. |
| caru-ini/stack-diagram (2026-11-25) | MIT and useful: it draws an architecture diagram from a one-sentence description. It is held back for now, because one of its steps offers to upload the finished diagram to the author's public gallery (stacks.caru.moe) with its `scripts/share.py`. The step asks the person first, but `scripts/vendor-skills.mjs` copies a skill whole and never changes its text, so the step cannot be left out. The owner can decide whether to take it with that step or have Catervas write its own diagram skill. |

On 2026-11-20 seventeen more were added from three new collections, all MIT, after their licence files were read: alirezarezvani/claude-skills (a broad collection of about 495 skills, of which ten were taken: pull-request review, a RAG architect, data quality auditing, Markdown documents, app store optimisation, product discovery, interface design systems, a financial analyst, process mapping, literature review, and two skills for building skills and MCP servers), daymade/claude-code-skills (five taken: GitHub review, GitHub operations, promptfoo evaluation, a UI designer), and danyuchn/asd-ste100-skill (one: rules for simple technical English). They were copied at the commits named in the catalogue entries, and none of them had a security finding in the scan described below (the one medium note on danyuchn's skill is that its folder name differs from the skill's name).

The rest of the 2026-11-20 candidates were left out or wait:

| Collection or skill | Decision and reason |
| --- | --- |
| tradermonty/claude-trading-skills (94 skills, MIT) | Not added yet. Its skills were flagged by the scan, mostly for test files and scripts that read session logs; none of the skills tried was clean enough to take this time. |
| daymade/tibo-reset-codex and daymade/cookie-copy | Left out. They copy the person's Google and ChatGPT sign-in cookies into other browser profiles, so the purpose itself is the concern. |
| daymade/cli-demo-generator | Left out for now. It hides a shell script in base64 and runs it from `/tmp`. A rewrite from scratch has not been done yet. |
| daymade auto-repo-setup and the prior-work hook | Left out. They install an automatic hook, which the library already leaves out. |
| daymade douban-skill | Left out. It uses an API key and an HMAC secret taken from another company's app. |
| daymade claude-switch-models-setup | Left out for now. It syncs settings and model keys across profiles, so it needs a deliberate choice. |
| daymade read-claude-web-conversation and read-claude-code-history | Left out for now. They read the person's own conversations, which is a privacy choice. |

On 2026-11-21 the daily search checked the skill candidates from GitHub and the skills.sh leaderboard and added none. TerminalSkills/skills (Apache-2.0, about 1,150 skill files) is one large collection across many products and was not checked skill by skill. DylXBT/claude-orchestrator-skills (MIT, 7 skills) has meta-skills for prompts, skill writing and workflows that overlap with skill-creator and prompt-optimizer, both already in the library. tmchow/agent-skills (MIT) has a YouTube downloader, which goes against YouTube's terms, and a browser skill for getting past bot checks. Neon, Lark, Azure, Prisma, Remotion and Google's Agents CLI are each about one company's product, and the "superpowers" forks copy a well-known name.

No skill was rewritten on 2026-11-20. The scan covered the 711 skill folders in the three collections and the flagged files were read by hand; the rest of the files were searched for commands that download and run code, for requests for passwords or keys, for reads of `~/.ssh` and similar folders, for encoded text and for instructions to ignore earlier ones. The scanner's findings were mostly false alarms, such as pytest files and scripts that mention Claude's settings. One right-to-left text mark is in a test fixture at the root of the Catervas repository, outside any skill.

## Bringing the skills up to date

`scripts/skill-sources.json` lists every skill, the collection it comes from and its group. To take newer versions, or to add a skill, download the collections into one folder (one checkout per collection, named like `anthropics_skills`), edit the list, and run:

```bash
node scripts/vendor-skills.mjs <the folder with the checkouts>
```

The script refuses a skill that has no usable name or description, or no licence, and it writes down the exact version each skill was copied from. Check the licence of a new collection by reading its licence file before adding it to the list. The script copies every skill again from the checkouts it is given, so to add skills without changing the ones already in the library, check each existing collection out at the version named in its `source` address in `catalog.json` first.

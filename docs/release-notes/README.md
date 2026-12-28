# Release notes

Each release of Catervas has a release note here, in a file named after its version, such as `0.1.3.md`. The note
goes into the version's pull request into `development`, beside the new version in `package.json`.

When the release reaches `main`, the workflow `.github/workflows/release.yml` makes the GitHub Release `v<version>`
with this note as its text. It is a draft at first, which only maintainers can see. All tests and the walk through the
desktop app then run on the same commit, and only after them the release becomes public. If a check fails, the release
stays hidden: open the run, and choose "Re-run failed jobs" or bring a correction to `main`. Every Catervas on a person's own computer then shows the note in the dashboard, and
`catervas update` shows it before it installs the release. Without a note, the release lists the merged pull
requests instead.

Write the note for the people who use Catervas, not for its developers:

- Start with a heading for each kind of change: "New", "Changed" and "Fixed". Leave out a heading with nothing under it.
- Give one line for each change that a person can see or use, in plain words, and say where in Catervas it is.
- Leave out changes that only touch tests or the build.
- Keep it short: a person reads it in the dashboard, in a small window.

To try the whole way without a release, run the workflow by hand with **rehearsal** on. It deletes its draft at the end.

An example:

```markdown
## New

- The Artifacts place can show one kind of artifact at a time. Press **Sheets** at the top to see only sheets.

## Fixed

- A long page no longer jumps to its top when you save it.
```

# Branch rules

These files are GitHub rulesets for the repository's two long-lived branches. A maintainer brings each one in
under Settings, Rules, Rulesets, New ruleset, Import a ruleset. They are kept here so that anyone can read the
rules the repository follows.

| Branch | What it is | Rules |
| --- | --- | --- |
| `development` | Where every change lands first, and the branch GitHub shows first. When the maintainers switch it on, each merge publishes a test package, `catervas@next`. | No direct pushes. Changes only through a pull request whose checks `no-png` and `test` passed. |
| `main` | Released code. Each release of `catervas` on npm comes from here, and the hosted service runs it. | No direct pushes. Pull requests only from `development` (a release) or a `hotfix/` branch (an urgent fix). The owner closes any other pull request by hand. Merged with a merge commit, so that `development` and `main` keep one history. |

After an urgent fix reaches `main`, `main` is merged back into `development` through a pull request, with a merge commit.

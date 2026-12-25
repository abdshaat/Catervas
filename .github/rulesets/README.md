# Branch rules

These files are GitHub rulesets for the repository's two long-lived branches and for the tags of its releases. A maintainer brings each one in
under Settings, Rules, Rulesets, New ruleset, Import a ruleset. They are kept here so that anyone can read the
rules the repository follows.

| Branch or tag | What it is | Rules |
| --- | --- | --- |
| `development` | Where every change lands first, and the branch GitHub shows first. | No direct pushes. Changes only through a pull request whose check `test` passed. |
| `main` | Released code. The Release workflow creates GitHub Releases here. | No direct pushes. Pull requests only from `development` (a release) or a `hotfix/` branch (an urgent fix). The owner closes any other pull request by hand. Merged with a merge commit, so that `development` and `main` keep one history. |
| `v*` | The tag of a release. Copies of Catervas install the code that it names. | Nobody can move or delete it. |

The check `test` waits for every part of `.github/workflows/ci.yml`, also for the walk through the desktop app where a
change can reach it. So a failed desktop app stops a merge, and the rules need no check of its own for it.

After an urgent fix reaches `main`, `main` is merged back into `development` through a pull request, with a merge commit.

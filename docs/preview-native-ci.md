# Native preview checks

Every PR keeps the Linux ownership check, the quality job and all browser shards. The `plan` job in `preview-native` prints the selected platforms and reason.

- On a lower stack layer or a standalone PR, changes to the native inspectors, their dependencies, the runtime or the native workflow run the full matrix. Gateway and preview UI changes also run both Windows Edge jobs. Other changes run the Linux ownership check.
- The native stack tip, pushes to `main` and manual runs get Linux, macOS and both Windows versions. Missing PR data, a changed commit or an unverifiable merge diff also select all four.
- Review the path rules in `scripts/plan-preview-native.ts` when adding an inspector dependency or changing the Windows fixtures. The diff uses both sides of renames.

Link draft PRs before marking them ready. Check the tip's current commit for all four jobs after changing the stack order. If reordering did not start a new run, use `gh workflow run preview-native.yml --ref <tip-branch>` and verify the resulting SHA before merging.

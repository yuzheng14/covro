# Native preview checks

Every PR keeps the Linux ownership check, the quality job and all browser shards. The `plan` job in `preview-native` prints the selected platforms and reason.

- On a lower stack layer or a standalone PR, changes to the native inspectors, their dependencies, the runtime or the native workflow run the full matrix. Gateway and preview UI changes also run both Windows Edge jobs. Other changes run the Linux ownership check.
- The native stack tip, pushes to `main` and manual runs get Linux, macOS and both Windows versions. Missing PR data, a changed commit or an unverifiable merge diff also select all four.
- Review the path rules in `scripts/plan-preview-native.ts` when adding an inspector dependency or changing the Windows fixtures. The diff uses both sides of renames.

Link draft PRs before marking them ready. Check the tip's current commit for all four jobs after changing the stack order. If reordering did not start a new run, use `gh workflow run preview-native.yml --ref <tip-branch>` and verify the resulting SHA before merging.

## Hosted runner capacity

`retry-preview-native` handles failed completions for same-repository PRs and pushes to `main`. It runs the retry script from the default branch. It does not check out PR code or read artifacts.

The script requests one job rerun only when every other job succeeded and GitHub explicitly reports a hosted runner acquisition failure on a cancelled ownership job with no runner or steps. It checks the current branch head and latest run attempt before making the request. It stops at attempt six, counting manual reruns too.

For a mixed failure, cancellation, missing evidence or exhausted budget, inspect the original job and its annotations. After an API timeout, check the run's latest attempt before retrying manually. A successful retry workflow only confirms that the decision completed. Check the original `preview-native` run for the test result.

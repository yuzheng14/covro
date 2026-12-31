# Changelog

## [0.36.0](https://github.com/yuzheng14/covro/compare/v0.35.0...v0.36.0) (2026-12-31)


### Features

* **approvals:** show verified delegated requests in the project inbox ([#790](https://github.com/yuzheng14/covro/pull/790)) ([e44ce29](https://github.com/yuzheng14/covro/commit/e44ce291070f0e614204e8db7dca5c84944dba39)), refs [#771](https://github.com/yuzheng14/covro/issues/771)
* **approvals:** verify delegated requests and send decisions back to the original session ([#786](https://github.com/yuzheng14/covro/pull/786)) ([3737f3a](https://github.com/yuzheng14/covro/commit/3737f3af683cfe889c27ac0adafd7319eab9cc62)), refs [#771](https://github.com/yuzheng14/covro/issues/771)
* **codex:** check instruction revisions on startup, resume, and compaction when hooks are available ([#783](https://github.com/yuzheng14/covro/pull/783)) ([5b335f1](https://github.com/yuzheng14/covro/commit/5b335f1728aa488c6a8f7e3474c4fbb83f0fb317)), refs [#581](https://github.com/yuzheng14/covro/issues/581)
* **conversation:** count delivered Agent messages in collapsed activity summaries ([#795](https://github.com/yuzheng14/covro/pull/795)) ([23d7144](https://github.com/yuzheng14/covro/commit/23d7144fba71791fcdf99466b77006389ac9dd57)), refs [#794](https://github.com/yuzheng14/covro/issues/794)
* **instructions:** expose scoped instruction settings and let managed sessions read their effective instructions ([#782](https://github.com/yuzheng14/covro/pull/782)) ([243c1f0](https://github.com/yuzheng14/covro/commit/243c1f0a091d2103df9a34c99b89f48954b166a0)), refs [#581](https://github.com/yuzheng14/covro/issues/581)
* **instructions:** store versioned instructions and resolve current team roles. Back up your data before upgrading to DB Schema 22 ([#781](https://github.com/yuzheng14/covro/pull/781)) ([416ed20](https://github.com/yuzheng14/covro/commit/416ed2023a978cd2c9529b4b3672000c40f99bd7)), refs [#581](https://github.com/yuzheng14/covro/issues/581)
* **preview:** download regular files of any format from authorized folders. Review existing grants, especially Full access, before allowing remote access ([#801](https://github.com/yuzheng14/covro/pull/801)) ([d087ab6](https://github.com/yuzheng14/covro/commit/d087ab6a1d8e55cb6b1f871504a78816229606ae))
* **preview:** download original files from preview toolbars and file path actions ([#780](https://github.com/yuzheng14/covro/pull/780)) ([031c0fd](https://github.com/yuzheng14/covro/commit/031c0fd986ed97a43cdf25c7be7c01ba901fe76a)), refs [#732](https://github.com/yuzheng14/covro/issues/732)
* **preview:** preview local SVG, AVIF, BMP, and ICO images and recognize APNG and JFIF files ([#798](https://github.com/yuzheng14/covro/pull/798)) ([af2a66e](https://github.com/yuzheng14/covro/commit/af2a66eb4c43e4d4581dbeaf8fb4b10b51523c95))
* **settings:** edit instance and session instructions with version checks ([#788](https://github.com/yuzheng14/covro/pull/788)) ([ef5d74b](https://github.com/yuzheng14/covro/commit/ef5d74b9316d0cb28136101d280631ccc7947682)), refs [#520](https://github.com/yuzheng14/covro/issues/520)
* **teams:** manage members, roles, and responsibilities in project teams ([#784](https://github.com/yuzheng14/covro/pull/784)) ([71a76b9](https://github.com/yuzheng14/covro/commit/71a76b9db4baa6acbb6496feea638fbf69ef4ca8)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** edit shared collaboration rules and compare member duties ([#789](https://github.com/yuzheng14/covro/pull/789)) ([30e92a6](https://github.com/yuzheng14/covro/commit/30e92a6a647b37ccc297a4c6bf30683423361111)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** link peer replies to tasks and escalate unresolved disagreements ([#785](https://github.com/yuzheng14/covro/pull/785)) ([1e4ce93](https://github.com/yuzheng14/covro/commit/1e4ce938e6d84a0a16a8590533568f181373a03c)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** prepare members before sending their first assignment ([#787](https://github.com/yuzheng14/covro/pull/787)) ([d9d6592](https://github.com/yuzheng14/covro/commit/d9d65926a06ac0645febe38ca4c84746b6eb2e77)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** render Markdown in current and earlier briefing results ([#792](https://github.com/yuzheng14/covro/pull/792)) ([7101bcd](https://github.com/yuzheng14/covro/commit/7101bcd4ab6bc739334da1dae867c8257cc75463)), refs [#767](https://github.com/yuzheng14/covro/issues/767)
* **teams:** track team setup and retry failed handoffs from the current session ([#791](https://github.com/yuzheng14/covro/pull/791)) ([a8fed3b](https://github.com/yuzheng14/covro/commit/a8fed3b52f5db0f0d1ebead7dc1540fc5b20cebd)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **ui:** use shared design tokens and align Teams card insets ([#777](https://github.com/yuzheng14/covro/pull/777)) ([de8e603](https://github.com/yuzheng14/covro/commit/de8e603d7d7029cbea327c89fc2296008fddc2c0)), refs [#520](https://github.com/yuzheng14/covro/issues/520)
* **ui:** share accessible control states and align wrapped task labels ([#778](https://github.com/yuzheng14/covro/pull/778)) ([03ba7e3](https://github.com/yuzheng14/covro/commit/03ba7e3512e089594c5e1e8e8c4309275ca416d7)), refs [#520](https://github.com/yuzheng14/covro/issues/520)


### Bug Fixes

* **conversation:** show external HTTPS images inline and restore opened thumbnails on return ([#765](https://github.com/yuzheng14/covro/pull/765)) ([3ce4f7f](https://github.com/yuzheng14/covro/commit/3ce4f7f90d32148f1f54ed2c9dcaefcfe3ad03cc)), refs [#730](https://github.com/yuzheng14/covro/issues/730)
* **preview:** select and copy parts of file paths in popovers ([#800](https://github.com/yuzheng14/covro/pull/800)) ([c0090c1](https://github.com/yuzheng14/covro/commit/c0090c1963da3c9659d06a85c9913a7330dfbdd4))
* **teams:** create teams directly from user requests in project sessions ([#799](https://github.com/yuzheng14/covro/pull/799)) ([ae7e056](https://github.com/yuzheng14/covro/commit/ae7e056a75e72a449b9b8ff3ec82307c7c8caa06)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** keep unassigned plans out of board exceptions ([#775](https://github.com/yuzheng14/covro/pull/775)) ([fa36652](https://github.com/yuzheng14/covro/commit/fa3665211ce8dd0a66301291351ec6418a825de2))

## [0.35.0](https://github.com/yuzheng14/covro/compare/v0.34.0...v0.35.0) (2026-12-29)


### Features

* **conversation:** collapse agent handoffs and tool retries into activity ([#754](https://github.com/yuzheng14/covro/pull/754)) ([86bef85](https://github.com/yuzheng14/covro/commit/86bef853fc64d4adffbb0b3eabc3b38b8250c53e)), refs [#520](https://github.com/yuzheng14/covro/issues/520)
* **conversation:** show confirmed subagent outcomes in expanded activity ([#751](https://github.com/yuzheng14/covro/pull/751)) ([015a5b0](https://github.com/yuzheng14/covro/commit/015a5b06afa6aa9b6b0f89d3dedd8072ca42484c)), refs [#520](https://github.com/yuzheng14/covro/issues/520)
* **mcp:** list the models available to a managed workspace ([#741](https://github.com/yuzheng14/covro/pull/741)) ([34c4d6c](https://github.com/yuzheng14/covro/commit/34c4d6c07a5b44227ce8ba0fb1c5281a996cd7dd)), refs [#724](https://github.com/yuzheng14/covro/issues/724)
* **mcp:** rename managed sessions without starting a turn ([#743](https://github.com/yuzheng14/covro/pull/743)) ([1b266d4](https://github.com/yuzheng14/covro/commit/1b266d4b8a084e4c82c2666ac55afdb15f04e5f4)), refs [#728](https://github.com/yuzheng14/covro/issues/728)
* **mcp:** select and verify model settings before the first session prompt ([#742](https://github.com/yuzheng14/covro/pull/742)) ([4ebeba7](https://github.com/yuzheng14/covro/commit/4ebeba761c8ea6e2818515bbdb88f2ef21a9496b)), refs [#725](https://github.com/yuzheng14/covro/issues/725)
* **sidebar:** allow pinning sessions outside a project ([#770](https://github.com/yuzheng14/covro/pull/770)) ([6763fb0](https://github.com/yuzheng14/covro/commit/6763fb06a3c8804d282fec0a55b779fb7271afcb)), refs [#729](https://github.com/yuzheng14/covro/issues/729)
* **sidebar:** preserve original session titles and highlight search matches ([#755](https://github.com/yuzheng14/covro/pull/755)) ([615735c](https://github.com/yuzheng14/covro/commit/615735c322516812dd5f42b35c0064c9a2b253b7)), refs [#520](https://github.com/yuzheng14/covro/issues/520)
* **teams:** track who picked up each version of a user response ([#748](https://github.com/yuzheng14/covro/pull/748)) ([3eba646](https://github.com/yuzheng14/covro/commit/3eba646187de546dd26e607b7fe8ded75cfbbfbd)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** group requests and results by task in the overview ([#753](https://github.com/yuzheng14/covro/pull/753)) ([03d654e](https://github.com/yuzheng14/covro/commit/03d654e3b155e98efbfad7caed3a22bf2c9674ff)), refs [#520](https://github.com/yuzheng14/covro/issues/520), [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** record task progress and load the timeline on demand ([#764](https://github.com/yuzheng14/covro/pull/764)) ([29208ad](https://github.com/yuzheng14/covro/commit/29208ad01573bcb13502d519107aaf556bf73f06)), refs [#520](https://github.com/yuzheng14/covro/issues/520), [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** open the exact revision chosen as the final result ([#752](https://github.com/yuzheng14/covro/pull/752)) ([fd29a4f](https://github.com/yuzheng14/covro/commit/fd29a4f0d77f65a207bc3c7121bf2301aef2ca75)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** separate user decisions from manual acceptance checks ([#747](https://github.com/yuzheng14/covro/pull/747)) ([140a084](https://github.com/yuzheng14/covro/commit/140a084eb347e35c292a7f888b07b0a3a9f233a2)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **workspace:** derive subagent progress from confirmed native events ([#744](https://github.com/yuzheng14/covro/pull/744)) ([ee2a8a8](https://github.com/yuzheng14/covro/commit/ee2a8a83562db05fefdc29160cea57113187a0cf))
* **workspace:** keep pinned sessions visible across project history pages ([#749](https://github.com/yuzheng14/covro/pull/749)) ([648d01b](https://github.com/yuzheng14/covro/commit/648d01bf3c31dd62abbf0f8bf2d19ec188177aa6)), refs [#729](https://github.com/yuzheng14/covro/issues/729)


### Bug Fixes

* **codex:** verify compatibility with Codex CLI 0.180.0 ([#722](https://github.com/yuzheng14/covro/pull/722)) ([6785f89](https://github.com/yuzheng14/covro/commit/6785f8916254c4981ea4319b8aa6c701a4059555)), refs [#69](https://github.com/yuzheng14/covro/issues/69)
* **mcp:** distinguish ordinary and managed delegation and report how far delivery progressed ([#740](https://github.com/yuzheng14/covro/pull/740)) ([a56d6ee](https://github.com/yuzheng14/covro/commit/a56d6ee397afcace97d259dcb54323a9dbfbeb24)), refs [#727](https://github.com/yuzheng14/covro/issues/727)
* **teams:** align overview card padding and nested corners ([#773](https://github.com/yuzheng14/covro/pull/773)) ([3f500e1](https://github.com/yuzheng14/covro/commit/3f500e1fdaca4c005d00a50eea1b29e39743f155)), refs [#520](https://github.com/yuzheng14/covro/issues/520)
* **teams:** show the latest delivery without resurfacing finished tasks ([#763](https://github.com/yuzheng14/covro/pull/763)) ([6182e0a](https://github.com/yuzheng14/covro/commit/6182e0aa6c6acfcf4fcc178a4fa72b2945ea7dbf)), refs [#520](https://github.com/yuzheng14/covro/issues/520), [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** show a single loading or retry state in task details ([#768](https://github.com/yuzheng14/covro/pull/768)) ([67fec5a](https://github.com/yuzheng14/covro/commit/67fec5a2314f9a0490dffcac76d0840af06e4e2f)), refs [#520](https://github.com/yuzheng14/covro/issues/520)


### Licensing

* **license:** adopt MIT + NO CLAUDE (MITNC-1.0) and preserve earlier MIT grants and third-party notices ([#723](https://github.com/yuzheng14/covro/pull/723)) ([db209ae](https://github.com/yuzheng14/covro/commit/db209aeea5136b4c4714ed039add4ea4d0a1d61f))

## [0.34.0](https://github.com/yuzheng14/covro/compare/v0.33.0...v0.34.0) (2026-12-28)


### Features

* **conversation:** isolate recoverable message requests from operation metadata ([#705](https://github.com/yuzheng14/covro/pull/705)) ([81210dc](https://github.com/yuzheng14/covro/commit/81210dcfd75ab2905482e33ec6b69ff70a76519f)), refs [#701](https://github.com/yuzheng14/covro/issues/701)
* **conversation:** recover failed sends inline without blocking the next message ([#715](https://github.com/yuzheng14/covro/pull/715)) ([3642413](https://github.com/yuzheng14/covro/commit/36424135574725a33760815c6c14ce2bfa69d2ce)), refs [#701](https://github.com/yuzheng14/covro/issues/701)
* **preview:** open draft and message images in the shared viewer ([#714](https://github.com/yuzheng14/covro/pull/714)) ([342a192](https://github.com/yuzheng14/covro/commit/342a192d446a893c664016c329cec781aa6f8f04)), refs [#646](https://github.com/yuzheng14/covro/issues/646)
* **preview:** support pinch, pan and double tap in the image viewer ([#708](https://github.com/yuzheng14/covro/pull/708)) ([7e05a56](https://github.com/yuzheng14/covro/commit/7e05a561a38a02a721f9fdda35a7afdba69d7f21)), refs [#646](https://github.com/yuzheng14/covro/issues/646)
* **teams:** batch prerequisite notices with bounded automatic reviews ([#716](https://github.com/yuzheng14/covro/pull/716)) ([0314c0b](https://github.com/yuzheng14/covro/commit/0314c0b6beb12da0f6f89659798c186b8362fea7)), refs [#703](https://github.com/yuzheng14/covro/issues/703)
* **teams:** control automatic reviews and inspect recent activity ([#717](https://github.com/yuzheng14/covro/pull/717)) ([089939b](https://github.com/yuzheng14/covro/commit/089939b76b8d55f964fcec197579a204a951a472)), refs [#703](https://github.com/yuzheng14/covro/issues/703)


### Bug Fixes

* **conversation:** fit image bubbles to their thumbnails ([#762](https://github.com/yuzheng14/covro/pull/762)) ([ee7b503](https://github.com/yuzheng14/covro/commit/ee7b503105a89fca2bec47d0895cbd3aebd4a3ad)), refs [#730](https://github.com/yuzheng14/covro/issues/730)
* **conversation:** refresh rejected turns and confirm a changed retry target ([#718](https://github.com/yuzheng14/covro/pull/718)) ([af441cf](https://github.com/yuzheng14/covro/commit/af441cf04864e1b3070eb90ecc8d7c98656be7d4)), refs [#701](https://github.com/yuzheng14/covro/issues/701)
* **conversation:** reopen rejected answers on the original question ([#721](https://github.com/yuzheng14/covro/pull/721)) ([97005a3](https://github.com/yuzheng14/covro/commit/97005a3a5385f15143014957a228cb92cc14708c)), refs [#701](https://github.com/yuzheng14/covro/issues/701)
* **history:** keep replies readable and fetch media and tool details on demand ([#759](https://github.com/yuzheng14/covro/pull/759)) ([54b92eb](https://github.com/yuzheng14/covro/commit/54b92eb2801c33edf463bb59f1feb5dcc7d3c503)), refs [#730](https://github.com/yuzheng14/covro/issues/730)
* **history:** keep verified pages across live session switches ([#758](https://github.com/yuzheng14/covro/pull/758)) ([0c7793b](https://github.com/yuzheng14/covro/commit/0c7793b24d0b9b28c9b7db6b7c72d8880acd64c1)), refs [#730](https://github.com/yuzheng14/covro/issues/730)
* **history:** keep visible turns and previews when sending images ([#739](https://github.com/yuzheng14/covro/pull/739)) ([d3efb03](https://github.com/yuzheng14/covro/commit/d3efb0322fae6833cea3190795a0ccc8b6a290c8)), refs [#730](https://github.com/yuzheng14/covro/issues/730)
* **markdown:** render CJK labels in inline and display math ([#733](https://github.com/yuzheng14/covro/pull/733)) ([ebb21d6](https://github.com/yuzheng14/covro/commit/ebb21d6135118832c82f7953cf84adfc89fa660c)), refs [#726](https://github.com/yuzheng14/covro/issues/726)
* **markdown:** render Unicode micro units in formula text ([#756](https://github.com/yuzheng14/covro/pull/756)) ([5d42ab4](https://github.com/yuzheng14/covro/commit/5d42ab46661dc3d966db051e9c9371e40b59128a)), refs [#577](https://github.com/yuzheng14/covro/issues/577)
* **preview:** keep close controls and return focus consistent ([#737](https://github.com/yuzheng14/covro/pull/737)) ([aac0ba0](https://github.com/yuzheng14/covro/commit/aac0ba0f4781305f69b7390a0707cd211ff2cdd2)), refs [#520](https://github.com/yuzheng14/covro/issues/520)
* **preview:** support trackpad pinch zoom around the pointer ([#760](https://github.com/yuzheng14/covro/pull/760)) ([0aa1b42](https://github.com/yuzheng14/covro/commit/0aa1b4243604e731b815a146ead77f4deb26583e)), refs [#646](https://github.com/yuzheng14/covro/issues/646)
* **teams:** restrict both briefing reads to user-visible records ([#711](https://github.com/yuzheng14/covro/pull/711)) ([a07d9d7](https://github.com/yuzheng14/covro/commit/a07d9d7473252cdeec7b4457111cfe7585e01de0)), refs [#698](https://github.com/yuzheng14/covro/issues/698)
* **web:** reduce repaint work when scrolling long replies ([#757](https://github.com/yuzheng14/covro/pull/757)) ([2a4f119](https://github.com/yuzheng14/covro/commit/2a4f119f7081a25f7dd35d301267d64027deabee)), refs [#730](https://github.com/yuzheng14/covro/issues/730)


### Performance Improvements

* **history:** bound initial snapshots and restore oversized turns on demand ([#734](https://github.com/yuzheng14/covro/pull/734)) ([6d84fe8](https://github.com/yuzheng14/covro/commit/6d84fe874de289b7591f4d1197b11fde753f8802)), refs [#730](https://github.com/yuzheng14/covro/issues/730)
* **mcp:** page authorized Teams tasks and inbox entries in SQLite ([#710](https://github.com/yuzheng14/covro/pull/710)) ([91bae3e](https://github.com/yuzheng14/covro/commit/91bae3e7eac3f054b2c3027764ba0010e331e056)), refs [#698](https://github.com/yuzheng14/covro/issues/698)
* **teams:** batch sibling reads and retain failed page cursors ([#713](https://github.com/yuzheng14/covro/pull/713)) ([968da63](https://github.com/yuzheng14/covro/commit/968da63719b10fa54b0271249834fa88ae01c2d2)), refs [#698](https://github.com/yuzheng14/covro/issues/698)
* **teams:** page the board, task branches and leader briefing on demand ([#719](https://github.com/yuzheng14/covro/pull/719)) ([9e455f9](https://github.com/yuzheng14/covro/commit/9e455f9d021cc5f9c20f6deaf4b382151d568794)), refs [#698](https://github.com/yuzheng14/covro/issues/698)
* **teams:** reuse tree counts across authorized page reads ([#712](https://github.com/yuzheng14/covro/pull/712)) ([d8bbada](https://github.com/yuzheng14/covro/commit/d8bbadad4b388af4146ebf31644ee10bd045c533)), refs [#698](https://github.com/yuzheng14/covro/issues/698)
* **teams:** serve versioned board summaries and scoped detail pages ([#709](https://github.com/yuzheng14/covro/pull/709)) ([dd4042c](https://github.com/yuzheng14/covro/commit/dd4042cacef7f651b34c53cd3e80c23db478ae3f)), refs [#698](https://github.com/yuzheng14/covro/issues/698)

## [0.33.0](https://github.com/yuzheng14/covro/compare/v0.32.0...v0.33.0) (2026-12-25)


### Features

* **conversation:** open file citations in assistant replies within the session's preview permissions ([#679](https://github.com/yuzheng14/covro/pull/679)) ([7c1fe71](https://github.com/yuzheng14/covro/commit/7c1fe714cea40fcab12d23f368e60193282c88f6)), refs [#673](https://github.com/yuzheng14/covro/issues/673), [#628](https://github.com/yuzheng14/covro/issues/628)
* **conversation:** show read-only cards with copyable IDs for supported `genui` automation references ([#681](https://github.com/yuzheng14/covro/pull/681)) ([a87222a](https://github.com/yuzheng14/covro/commit/a87222aad98ccaf2dafac7b356dcd06c89f7e81c)), refs [#673](https://github.com/yuzheng14/covro/issues/673), [#628](https://github.com/yuzheng14/covro/issues/628)
* **mcp:** let managed team members submit requests and leaders process them ([#685](https://github.com/yuzheng14/covro/pull/685)) ([c9bba3c](https://github.com/yuzheng14/covro/commit/c9bba3c2e1d97b9b8c8c4d41d5d20ded6dbf73d0)), refs [#628](https://github.com/yuzheng14/covro/issues/628), [#677](https://github.com/yuzheng14/covro/issues/677)
* **sidebar:** offer the same session actions in the right-click and dropdown menus ([#683](https://github.com/yuzheng14/covro/pull/683)) ([1e66793](https://github.com/yuzheng14/covro/commit/1e66793c8614c7ab95f425446a976bd83701c7a1)), refs [#671](https://github.com/yuzheng14/covro/issues/671), [#627](https://github.com/yuzheng14/covro/issues/627), [#520](https://github.com/yuzheng14/covro/issues/520)
* **teams:** add a status overview and a filterable task tree ([#676](https://github.com/yuzheng14/covro/pull/676)) ([d276dd7](https://github.com/yuzheng14/covro/commit/d276dd75eb7f9367dcda59c158bcfc46ddd515b7)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** hide closed task groups by default in the overview ([#699](https://github.com/yuzheng14/covro/pull/699)) ([3c3d5b3](https://github.com/yuzheng14/covro/commit/3c3d5b3747459128c26ba7ec58ad274bc00ae788)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** let users open a member's original approval request from the leader briefing ([#689](https://github.com/yuzheng14/covro/pull/689)) ([675bf3c](https://github.com/yuzheng14/covro/commit/675bf3cd3fb584f849bf64c8cd1ecb26e9298fa8)), refs [#678](https://github.com/yuzheng14/covro/issues/678), [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** save leader inbox items, revisions and processing history ([#684](https://github.com/yuzheng14/covro/pull/684)) ([6f75db1](https://github.com/yuzheng14/covro/commit/6f75db1027f2650d69693ab470771fb53e3ae6f6)), refs [#628](https://github.com/yuzheng14/covro/issues/628), [#677](https://github.com/yuzheng14/covro/issues/677)
* **teams:** limit approval links to the browser briefing ([#688](https://github.com/yuzheng14/covro/pull/688)) ([06ba8b3](https://github.com/yuzheng14/covro/commit/06ba8b394ea564af4dd7dc122a5a04518f96dffc)), refs [#628](https://github.com/yuzheng14/covro/issues/628), [#678](https://github.com/yuzheng14/covro/issues/678)
* **teams:** show read-only leader activity in task details ([#686](https://github.com/yuzheng14/covro/pull/686)) ([f085686](https://github.com/yuzheng14/covro/commit/f085686cddded405fe3dce9866d07e6c8c4348b4)), refs [#628](https://github.com/yuzheng14/covro/issues/628), [#677](https://github.com/yuzheng14/covro/issues/677)


### Bug Fixes

* **mobile:** keep the composer within reach when rotating to landscape with the keyboard open ([#692](https://github.com/yuzheng14/covro/pull/692)) ([612133d](https://github.com/yuzheng14/covro/commit/612133d2f1c44228773556feac9ee4918656bdd3)), refs [#648](https://github.com/yuzheng14/covro/issues/648)
* **mobile:** reduce the gap below the composer when the on-screen keyboard resizes the page ([#731](https://github.com/yuzheng14/covro/pull/731)) ([b15cfdc](https://github.com/yuzheng14/covro/commit/b15cfdc3cb8a80271bd1f1f081897f9f8da92cb6)), refs [#648](https://github.com/yuzheng14/covro/issues/648)
* **shell:** run commands in authorized directories for sessions without a project ([#682](https://github.com/yuzheng14/covro/pull/682)) ([295589c](https://github.com/yuzheng14/covro/commit/295589c8896bad8c27b7c4937bcad72ccf1c334f)), refs [#674](https://github.com/yuzheng14/covro/issues/674)
* **teams:** align the controls for additional issues and read results on wide and narrow screens ([#697](https://github.com/yuzheng14/covro/pull/697)) ([c9be747](https://github.com/yuzheng14/covro/commit/c9be74774ec4439f05c7d50e8b37def9df0781d3)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **workspace:** preserve keyboard focus when an approval disappears ([#690](https://github.com/yuzheng14/covro/pull/690)) ([c7c2f3c](https://github.com/yuzheng14/covro/commit/c7c2f3c3cfa302f5d0a3c2cc7d128bd884c25f45)), refs [#520](https://github.com/yuzheng14/covro/issues/520)

## [0.32.0](https://github.com/yuzheng14/covro/compare/v0.31.0...v0.32.0) (2026-12-21)


### Features

* **mcp:** let leaders answer team questions or refer them with context ([#663](https://github.com/yuzheng14/covro/pull/663)) ([6890e3d](https://github.com/yuzheng14/covro/commit/6890e3d4962d1389440d20fc1f9b2cb7e61ebf38)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **sidebar:** mark sessions unread and return to them later ([#664](https://github.com/yuzheng14/covro/pull/664)) ([7406cd9](https://github.com/yuzheng14/covro/commit/7406cd92b28daa8cb235127e19f5b7ef95019f87)), refs [#627](https://github.com/yuzheng14/covro/issues/627)
* **sidebar:** open Account from the quota indicator ([#656](https://github.com/yuzheng14/covro/pull/656)) ([b80108f](https://github.com/yuzheng14/covro/commit/b80108fd26d564cd4e39813e206a8c8340c402b8)), refs [#630](https://github.com/yuzheng14/covro/issues/630)
* **sidebar:** show how long until each quota window resets ([#658](https://github.com/yuzheng14/covro/pull/658)) ([e51ba7b](https://github.com/yuzheng14/covro/commit/e51ba7bcc3dd3c5dbef7c312e8603429a295c86b)), refs [#634](https://github.com/yuzheng14/covro/issues/634)
* **sidebar:** show remaining Credits when a quota window is exhausted ([#657](https://github.com/yuzheng14/covro/pull/657)) ([faab04e](https://github.com/yuzheng14/covro/commit/faab04ea88b4f7030745565b87340de0f0851a2d)), refs [#633](https://github.com/yuzheng14/covro/issues/633)
* **teams:** batch automatic reviews for idle managed leaders ([#665](https://github.com/yuzheng14/covro/pull/665)) ([ae0675c](https://github.com/yuzheng14/covro/commit/ae0675cac8fbe4799d1c3a57488ccb8d910c40b5)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** dispatch work explicitly and reconcile delivery receipts ([#662](https://github.com/yuzheng14/covro/pull/662)) ([76ad9b5](https://github.com/yuzheng14/covro/commit/76ad9b578d7068553dc1b1c1c8d00a482728521d)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** edit member roles and opt into leader review ([#666](https://github.com/yuzheng14/covro/pull/666)) ([8fd5490](https://github.com/yuzheng14/covro/commit/8fd549022d7432e95b7b82cca5494201170b93aa)), refs [#653](https://github.com/yuzheng14/covro/issues/653)
* **teams:** focus the board on root tasks and user decisions ([#675](https://github.com/yuzheng14/covro/pull/675)) ([be5344c](https://github.com/yuzheng14/covro/commit/be5344c982e46439b6f7746b03a3ad615fec66de)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** group work by root task and show explicit handoffs ([#667](https://github.com/yuzheng14/covro/pull/667)) ([4541043](https://github.com/yuzheng14/covro/commit/45410435ee3a73a3b54ff805026bd8008a97e80b)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** keep internal handoffs in task details and present decisions ([#668](https://github.com/yuzheng14/covro/pull/668)) ([43a6e1b](https://github.com/yuzheng14/covro/commit/43a6e1bb3cca7f03f853fa78690422a9d14f08d9)), refs [#654](https://github.com/yuzheng14/covro/issues/654)
* **teams:** persist task trees and route member questions to leaders ([#661](https://github.com/yuzheng14/covro/pull/661)) ([054db45](https://github.com/yuzheng14/covro/commit/054db45d4fbc38b011a2c3bf312d3c06c15d48f9)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** read results and answer questions in the leader session ([#669](https://github.com/yuzheng14/covro/pull/669)) ([8d8d5ec](https://github.com/yuzheng14/covro/commit/8d8d5ec87a7483aeaf8017e58cb37e4906ac1e6a)), refs [#628](https://github.com/yuzheng14/covro/issues/628)


### Bug Fixes

* **codex:** validate Codex CLI 0.179.0 compatibility ([#631](https://github.com/yuzheng14/covro/pull/631)) ([85e4e57](https://github.com/yuzheng14/covro/commit/85e4e57463c6f7f5f0e4ec7eba424703bb0cfc82))
* **composer:** keep mobile controls reachable with the keyboard open ([#659](https://github.com/yuzheng14/covro/pull/659)) ([9dd7814](https://github.com/yuzheng14/covro/commit/9dd7814ee83233b7f9c762f5aff798aa39b9f189)), refs [#648](https://github.com/yuzheng14/covro/issues/648)
* **skills:** explain how to send selected skills after the active turn ([#655](https://github.com/yuzheng14/covro/pull/655)) ([52b5322](https://github.com/yuzheng14/covro/commit/52b5322bb7ff3f62561ddb31ccf7ee1a3c8a8501)), refs [#625](https://github.com/yuzheng14/covro/issues/625)
* **teams:** keep long session lists clear of the editor actions ([#650](https://github.com/yuzheng14/covro/pull/650)) ([9351363](https://github.com/yuzheng14/covro/commit/93513638ca3d7dca7aa95e83224e44200ac9d466)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** use shared selects for tasks, revisions and team switching ([#651](https://github.com/yuzheng14/covro/pull/651)) ([8a58e1c](https://github.com/yuzheng14/covro/commit/8a58e1c5006aa05643e0446f6ff6db8c59c8184a)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** use the shared project picker for existing sessions ([#649](https://github.com/yuzheng14/covro/pull/649)) ([2da8481](https://github.com/yuzheng14/covro/commit/2da84814c57ce3626e93af06cade0df14a3c253a)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **workspace:** restore focus after Teams and approval navigation ([#660](https://github.com/yuzheng14/covro/pull/660)) ([67a1c8a](https://github.com/yuzheng14/covro/commit/67a1c8a5934befa20546f899b8bdea78b0f86e7a)), refs [#520](https://github.com/yuzheng14/covro/issues/520)

## [0.31.0](https://github.com/yuzheng14/covro/compare/v0.30.0...v0.31.0) (2026-12-18)


### Features

* **mcp:** let managed sessions report progress and deliver results ([#638](https://github.com/yuzheng14/covro/pull/638)) ([96c743e](https://github.com/yuzheng14/covro/commit/96c743e2df29abe901e73a5b8f75b70eac5d58a9)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** authorize team requests against live sessions ([#637](https://github.com/yuzheng14/covro/pull/637)) ([4296011](https://github.com/yuzheng14/covro/commit/429601183770778c0bd67b5ea424b8c10e764bda)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** choose a leader and members from existing sessions ([#641](https://github.com/yuzheng14/covro/pull/641)) ([16cb7b3](https://github.com/yuzheng14/covro/commit/16cb7b359905505b6b8707af321a222e02c1de31)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** persist team tasks and versioned results in schema 16 ([#636](https://github.com/yuzheng14/covro/pull/636)) ([8cb17d9](https://github.com/yuzheng14/covro/commit/8cb17d9e5ace9dbb6a59d8e70159619ee297e440)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** read and copy versioned results from the board ([#642](https://github.com/yuzheng14/covro/pull/642)) ([aa17a2a](https://github.com/yuzheng14/covro/commit/aa17a2a9794e30ec89e8231a2f2dbbee105e1d93)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **teams:** track assignments and open the source of a blocker ([#640](https://github.com/yuzheng14/covro/pull/640)) ([ac01190](https://github.com/yuzheng14/covro/commit/ac0119068275518a1d0218d1afadceec046d093b)), refs [#628](https://github.com/yuzheng14/covro/issues/628)
* **web:** opt in to Teams in experimental settings ([#639](https://github.com/yuzheng14/covro/pull/639)) ([2f3c35c](https://github.com/yuzheng14/covro/commit/2f3c35cd8ad210e11d20f0ff2288725368e43b7f)), refs [#628](https://github.com/yuzheng14/covro/issues/628)


### Bug Fixes

* **web:** keep the Teams notice tappable after closing approvals ([#643](https://github.com/yuzheng14/covro/pull/643)) ([bdf7a84](https://github.com/yuzheng14/covro/commit/bdf7a843c38edbc97376021d2004f04a9cefa9bc)), refs [#520](https://github.com/yuzheng14/covro/issues/520)
* **workspace:** position the quote button above selected text ([#644](https://github.com/yuzheng14/covro/pull/644)) ([4d8bb58](https://github.com/yuzheng14/covro/commit/4d8bb5803b1d4344a1e16be4e24bbfb561077e95)), refs [#624](https://github.com/yuzheng14/covro/issues/624)

## [0.30.0](https://github.com/yuzheng14/covro/compare/v0.29.0...v0.30.0) (2026-12-17)


### Features

* **settings:** make new-session model defaults an explicit choice ([#621](https://github.com/yuzheng14/covro/issues/621)) ([ae916ca](https://github.com/yuzheng14/covro/commit/ae916ca4882cc862777f4d0f37558c028893fc2c)), closes [#612](https://github.com/yuzheng14/covro/issues/612)


### Bug Fixes

* **composer:** keep model controls visible as the workspace resizes ([#622](https://github.com/yuzheng14/covro/issues/622)) ([2c25b40](https://github.com/yuzheng14/covro/commit/2c25b403075ce5cdb15225bcdd15e14124ba5890)), refs [#520](https://github.com/yuzheng14/covro/issues/520)

## [0.29.0](https://github.com/yuzheng14/covro/compare/v0.28.0...v0.29.0) (2026-12-17)

### Features

* **conversation:** collapse messages between Agents into compact rows. Incoming messages appear on the left and outgoing messages on the right, with arrows to show direction. Expand a row to read or copy the full message. ([#616](https://github.com/yuzheng14/covro/pull/616)) ([5e2171c](https://github.com/yuzheng14/covro/commit/5e2171cb9d7f441cbf75d445b9644917ba661754)), closes [#607](https://github.com/yuzheng14/covro/issues/607)
* **notifications:** keep separate links for identical Agent alerts in the same turn, even after the conversation reloads. ([#618](https://github.com/yuzheng14/covro/pull/618)) ([512898f](https://github.com/yuzheng14/covro/commit/512898fe98c7d915d58bad1ffe3ed26d41f7fe69)), refs [#604](https://github.com/yuzheng14/covro/issues/604)
* **notifications:** open the original Agent notice from a system notification or an in-app alert. ([#619](https://github.com/yuzheng14/covro/pull/619)) ([ca951b1](https://github.com/yuzheng14/covro/commit/ca951b19ac9812bdc07dd79b69a75d07fe35fe7a)), closes [#604](https://github.com/yuzheng14/covro/issues/604)

### Usability Improvements

* **web:** keep approval controls in place on small screens and show token usage and the optional budget in the compact session goal. ([#615](https://github.com/yuzheng14/covro/pull/615)) ([780cb57](https://github.com/yuzheng14/covro/commit/780cb574efad08666afbc8e5abc8f1d93dbb6dbe)), refs [#520](https://github.com/yuzheng14/covro/issues/520)
* **conversation:** keep your paragraph and draft selection in view when switching projects or resizing the window. Quote selected text in your draft and use the centered “Back to latest” button to return to new replies. ([#617](https://github.com/yuzheng14/covro/pull/617)) ([b2fd7e1](https://github.com/yuzheng14/covro/commit/b2fd7e10ed74994132dd2237ba756923971d3801)), refs [#520](https://github.com/yuzheng14/covro/issues/520)

### Bug Fixes

* **conversation:** if the server has no record of a follow-up after a connection loss, you can clear the local reminder and send again. Your draft and attachments stay in place, the task keeps running and nothing is resent automatically. ([#613](https://github.com/yuzheng14/covro/pull/613)) ([0447302](https://github.com/yuzheng14/covro/commit/04473023efe7beaed13a81a8903ccf4f7377be2a)), closes [#605](https://github.com/yuzheng14/covro/issues/605)
* **conversation:** keep the header, sidebar and composer in place when you jump to a message to check its delivery. ([#614](https://github.com/yuzheng14/covro/pull/614)) ([517c9a8](https://github.com/yuzheng14/covro/commit/517c9a8f78535d020ed9aeaa748466b4ffa46c3d)), closes [#606](https://github.com/yuzheng14/covro/issues/606)

## [0.28.0](https://github.com/yuzheng14/covro/compare/v0.27.0...v0.28.0) (2026-12-16)


### Features

* **mcp:** expose manual configuration reload to managed sessions ([#595](https://github.com/yuzheng14/covro/issues/595)) ([6764765](https://github.com/yuzheng14/covro/commit/67647657a3f1d071dd66103a964cd22382edf463)), closes [#593](https://github.com/yuzheng14/covro/issues/593)
* **mcp:** reload instance configuration and verify loaded sessions ([#594](https://github.com/yuzheng14/covro/issues/594)) ([a940523](https://github.com/yuzheng14/covro/commit/a940523f54c31e6ad06ee5921de851906f4b2e28)), closes [#593](https://github.com/yuzheng14/covro/issues/593)
* **server:** continue saved conversations in another registered project ([#597](https://github.com/yuzheng14/covro/issues/597)) ([b9cc9fe](https://github.com/yuzheng14/covro/commit/b9cc9fed0c1fc351be458131e7b2ff73b07dfeee)), refs [#444](https://github.com/yuzheng14/covro/issues/444)
* **settings:** reload MCP and plugin configuration on demand ([#596](https://github.com/yuzheng14/covro/issues/596)) ([c1cd7d1](https://github.com/yuzheng14/covro/commit/c1cd7d12874c2a14198735dd665296a829b9611d)), closes [#593](https://github.com/yuzheng14/covro/issues/593)
* **web:** continue a session in another project from the sidebar ([#599](https://github.com/yuzheng14/covro/issues/599)) ([7abfea4](https://github.com/yuzheng14/covro/commit/7abfea4d56577212e8c90b45eb588ec059d22fe1)), refs [#444](https://github.com/yuzheng14/covro/issues/444)


### Bug Fixes

* **web:** dismiss native menus before closing the file preview ([#600](https://github.com/yuzheng14/covro/issues/600)) ([bc81392](https://github.com/yuzheng14/covro/commit/bc81392dfef5eb59b4a84348a6cd2665af203510)), refs [#520](https://github.com/yuzheng14/covro/issues/520)
* **web:** keep session recovery actions readable on small screens ([#602](https://github.com/yuzheng14/covro/issues/602)) ([76f8d56](https://github.com/yuzheng14/covro/commit/76f8d560abd69752241e2d39a4c57ec75a19c040)), refs [#520](https://github.com/yuzheng14/covro/issues/520)
* **web:** restore approval focus after checking a missing receipt ([#601](https://github.com/yuzheng14/covro/issues/601)) ([07c8ad1](https://github.com/yuzheng14/covro/commit/07c8ad13123a30ef922d4ed2164b2d208be92cd1)), refs [#520](https://github.com/yuzheng14/covro/issues/520)
* **web:** translate failures when loading earlier messages ([#603](https://github.com/yuzheng14/covro/issues/603)) ([020d0cd](https://github.com/yuzheng14/covro/commit/020d0cd541ae4ff48613cb1058e9795d1583624e)), refs [#520](https://github.com/yuzheng14/covro/issues/520)

## [0.27.0](https://github.com/yuzheng14/covro/compare/v0.26.0...v0.27.0) (2026-12-16)


### Features

* **auth:** configure how long remembered sign-ins last ([#582](https://github.com/yuzheng14/covro/issues/582)) ([adf1767](https://github.com/yuzheng14/covro/commit/adf1767938f38c8ae82b3fb7834e5a96ab42cbc1)), closes [#580](https://github.com/yuzheng14/covro/issues/580)
* **markdown:** render math in replies and file previews ([#591](https://github.com/yuzheng14/covro/issues/591)) ([a498a61](https://github.com/yuzheng14/covro/commit/a498a61fc1f0a87b8320c546146b113e12e739e4)), closes [#577](https://github.com/yuzheng14/covro/issues/577)


### Bug Fixes

* **auth:** show password errors under the matching fields ([#583](https://github.com/yuzheng14/covro/issues/583)) ([cc016f8](https://github.com/yuzheng14/covro/commit/cc016f8175abf5c5a960d59c735885c40287a20e)), closes [#579](https://github.com/yuzheng14/covro/issues/579)
* **backups:** keep verification and recovery tied to the selected snapshot ([#587](https://github.com/yuzheng14/covro/issues/587)) ([ef8eeeb](https://github.com/yuzheng14/covro/commit/ef8eeebc02d987cf05059ef062d54b3c235eaa6d))
* **settings:** focus the draft recovery notice after it mounts ([#590](https://github.com/yuzheng14/covro/issues/590)) ([8fbd2ce](https://github.com/yuzheng14/covro/commit/8fbd2ce3d4cc4979fbf961488f265902b9793a4f))
* **settings:** preserve configuration drafts across conflicting saves ([#584](https://github.com/yuzheng14/covro/issues/584)) ([5e9dae5](https://github.com/yuzheng14/covro/commit/5e9dae53dcf08132aa00d5d1f8895d8d23e72f15))
* **settings:** reconcile pending configuration with restart outcomes ([#585](https://github.com/yuzheng14/covro/issues/585)) ([6b2acd7](https://github.com/yuzheng14/covro/commit/6b2acd76f70ff2f8d87f9237998504c35e3a19ed))
* **updates:** distinguish recovery outcomes from the next candidate ([#589](https://github.com/yuzheng14/covro/issues/589)) ([bf456a5](https://github.com/yuzheng14/covro/commit/bf456a58142fc6bd6405ad83fe3d82a00708873f))

## [0.26.0](https://github.com/yuzheng14/covro/compare/v0.25.0...v0.26.0) (2026-12-16)


### Features

* **auth:** protect Covro with host-managed credentials and revocable sessions ([#563](https://github.com/yuzheng14/covro/issues/563)) ([6de8038](https://github.com/yuzheng14/covro/commit/6de8038cd92ee1d23fb46a2ac7fb82cc52477292))
* **auth:** sign in with WebAuthn passkeys ([#565](https://github.com/yuzheng14/covro/issues/565)) ([af39d49](https://github.com/yuzheng14/covro/commit/af39d495d98a498df41d56a005ff059f1410b6cb))
* **auth:** verify password mode changes and restart when idle ([#574](https://github.com/yuzheng14/covro/issues/574)) ([19f5779](https://github.com/yuzheng14/covro/commit/19f5779738d2eaf0715835ad42b4f4a51c70565b))
* **conversation:** recover interrupted messages with unconfirmed delivery ([#567](https://github.com/yuzheng14/covro/issues/567)) ([a4c9cb7](https://github.com/yuzheng14/covro/commit/a4c9cb777649696a2dce3e145e4e0fcff0a0ac78)), closes [#561](https://github.com/yuzheng14/covro/issues/561)
* **settings:** manage password sign-in from the browser ([#575](https://github.com/yuzheng14/covro/issues/575)) ([e9fa595](https://github.com/yuzheng14/covro/commit/e9fa5956154c49b9b62d15f946a737baf5de791b))
* **web:** navigate changed files and choose review scope in place ([#569](https://github.com/yuzheng14/covro/issues/569)) ([f526102](https://github.com/yuzheng14/covro/commit/f526102b43ba356dedf5f8142ed05807759c6b99))
* **web:** return to skill search and locate unresolved messages ([#571](https://github.com/yuzheng14/covro/issues/571)) ([fcdbf91](https://github.com/yuzheng14/covro/commit/fcdbf9136eb395ee3f74e93139d535879f1adbe0))
* **web:** show project commands and development service status ([#570](https://github.com/yuzheng14/covro/issues/570)) ([47fbc7e](https://github.com/yuzheng14/covro/commit/47fbc7e758a18b1c488decffb45e46521a1a1b11))
* **web:** sign in with a password and manage connected devices ([#564](https://github.com/yuzheng14/covro/issues/564)) ([67e545a](https://github.com/yuzheng14/covro/commit/67e545a514410230c796237033f37c4329e88111)), closes [#560](https://github.com/yuzheng14/covro/issues/560)


### Bug Fixes

* **codex:** validate Codex CLI 0.178.0 compatibility ([#578](https://github.com/yuzheng14/covro/issues/578)) ([f3d2456](https://github.com/yuzheng14/covro/commit/f3d245673cb036e7299fcdfd13cb1e8ec122224b))
* **conversation:** keep agent names within two lines ([#568](https://github.com/yuzheng14/covro/issues/568)) ([307ff8f](https://github.com/yuzheng14/covro/commit/307ff8fc8d8879e0bb9316efb31589723877ff94)), closes [#553](https://github.com/yuzheng14/covro/issues/553)

## [0.25.0](https://github.com/yuzheng14/covro/compare/v0.24.0...v0.25.0) (2026-12-15)


### Features

* **activity:** surface live work and clarify automatic reviews ([#554](https://github.com/yuzheng14/covro/issues/554)) ([69e0c61](https://github.com/yuzheng14/covro/commit/69e0c6172bdc6e8c5367dab7073a3123d579056c))
* **approvals:** clarify source decisions and separate questions from grants ([#555](https://github.com/yuzheng14/covro/issues/555)) ([72ade56](https://github.com/yuzheng14/covro/commit/72ade56a352fb67edd18992bc8b7e84a8e696351))
* **mcp:** report the running Covro build and Codex status ([#549](https://github.com/yuzheng14/covro/issues/549)) ([3fef0e3](https://github.com/yuzheng14/covro/commit/3fef0e3b7874660aec5dd1afddba899eed731064)), closes [#546](https://github.com/yuzheng14/covro/issues/546)
* **preview:** center image zoom and show media sources and duration ([#558](https://github.com/yuzheng14/covro/issues/558)) ([743b0b7](https://github.com/yuzheng14/covro/commit/743b0b7bd441b2670c4e3d91b0ae7be3d33bfab8))
* **preview:** keep document navigation and reading positions in the workspace ([#557](https://github.com/yuzheng14/covro/issues/557)) ([7ab2c9d](https://github.com/yuzheng14/covro/commit/7ab2c9d3288477a20592342fc22acd0193a189df))
* **reader:** make wide Markdown and diagrams easier to navigate ([#550](https://github.com/yuzheng14/covro/issues/550)) ([c5a6796](https://github.com/yuzheng14/covro/commit/c5a67968c636906a3c574b264a41eb28f227b6d0))
* **settings:** support Persistent reasoning effort from provider catalogs ([#556](https://github.com/yuzheng14/covro/issues/556)) ([973f446](https://github.com/yuzheng14/covro/commit/973f446f1571adab31fd69135ae826048a415339)), closes [#536](https://github.com/yuzheng14/covro/issues/536)
* **tasks:** show loop schedules and link notifications to their source ([#559](https://github.com/yuzheng14/covro/issues/559)) ([9cd089e](https://github.com/yuzheng14/covro/commit/9cd089e7166a0fe8dfab1dfda297ff6a653c3a54))


### Bug Fixes

* **preview:** explain why audio and video files cannot open ([#541](https://github.com/yuzheng14/covro/issues/541)) ([e00a219](https://github.com/yuzheng14/covro/commit/e00a2191d70dffeb4a6f56cdca373abeef721dad))
* **web:** recover workspace and session loading after connection loss ([#551](https://github.com/yuzheng14/covro/issues/551)) ([832d58f](https://github.com/yuzheng14/covro/commit/832d58f76f2ff908cce9d7c9c52949ff13534835)), closes [#547](https://github.com/yuzheng14/covro/issues/547)

## [0.24.0](https://github.com/yuzheng14/covro/compare/v0.23.0...v0.24.0) (2026-12-14)


### Features

* **codex:** verify thread and model capabilities before sending media ([#529](https://github.com/yuzheng14/covro/issues/529)) ([1481356](https://github.com/yuzheng14/covro/commit/1481356d7d83a065832ba8e1adbc274d5d38ce93))
* **conversation:** retry, edit and delete failed messages ([#544](https://github.com/yuzheng14/covro/issues/544)) ([0a0f421](https://github.com/yuzheng14/covro/commit/0a0f421ca9e964a0bd92963cd151c766bff0f779))
* **conversation:** streamline the reading view and expand turn metrics on demand ([#528](https://github.com/yuzheng14/covro/issues/528)) ([a0d4146](https://github.com/yuzheng14/covro/commit/a0d41460eeba830b8fb912ab03374b59cd696022))
* **projects:** keep import and management actions in view ([#534](https://github.com/yuzheng14/covro/issues/534)) ([a50c46e](https://github.com/yuzheng14/covro/commit/a50c46ef5a2c31ea0b1bac99069e90921c38db5c))
* **server:** bind private media uploads to session and turn receipts ([#530](https://github.com/yuzheng14/covro/issues/530)) ([ab605af](https://github.com/yuzheng14/covro/commit/ab605af46746532640fae62d2ff5485ee32a6ae9))
* **sidebar:** unify workspace navigation and session actions ([#532](https://github.com/yuzheng14/covro/issues/532)) ([d60362c](https://github.com/yuzheng14/covro/commit/d60362c8b8253c0b91c4869362a331c20d7c36bc))
* **ui:** clarify workspace startup and compatibility states ([#527](https://github.com/yuzheng14/covro/issues/527)) ([fb255c7](https://github.com/yuzheng14/covro/commit/fb255c76d6db181a8f743416921e9d64963861e7))
* **ui:** unify session headers and draft project selection ([#533](https://github.com/yuzheng14/covro/issues/533)) ([6d04a20](https://github.com/yuzheng14/covro/commit/6d04a20d066cc18268550916d75ac44f37a521f9))
* **web:** attach audio and video to drafts, turns and live instructions ([#531](https://github.com/yuzheng14/covro/issues/531)) ([eb044ff](https://github.com/yuzheng14/covro/commit/eb044ff50b4b33f3d7c5d6a61346ca53da9ffa3c))
* **web:** streamline the workspace composer and its controls ([#535](https://github.com/yuzheng14/covro/issues/535)) ([269fa49](https://github.com/yuzheng14/covro/commit/269fa4986f41fa05a7d2a1e590a0557295faf539))


### Bug Fixes

* **media:** recognize dotted Video Understanding tool names ([#543](https://github.com/yuzheng14/covro/issues/543)) ([f90cd07](https://github.com/yuzheng14/covro/commit/f90cd072401f6bc0dd7381b5e5690f764009b661))
* **sidebar:** clamp long session detail headings ([#525](https://github.com/yuzheng14/covro/issues/525)) ([aeb7464](https://github.com/yuzheng14/covro/commit/aeb7464b434aee80a8cc1e1cffbd70d06bfbf84d)), closes [#524](https://github.com/yuzheng14/covro/issues/524)
* **sidebar:** let users reorder the Unassigned group ([#540](https://github.com/yuzheng14/covro/issues/540)) ([03efc17](https://github.com/yuzheng14/covro/commit/03efc178cc216cb65f562a46a0ab8105c4a88aaf))
* **updates:** show installed release notes after an upgrade ([#523](https://github.com/yuzheng14/covro/issues/523)) ([18785a0](https://github.com/yuzheng14/covro/commit/18785a07efd58fbb878ca69cac51eca0fce4e2ce)), closes [#521](https://github.com/yuzheng14/covro/issues/521)

## [0.23.0](https://github.com/yuzheng14/covro/compare/v0.22.0...v0.23.0) (2026-12-14)


### Features

* **preview:** configure file access for the entire Covro instance ([#512](https://github.com/yuzheng14/covro/issues/512)) ([f1cc2e2](https://github.com/yuzheng14/covro/commit/f1cc2e2a36edf1998e1e04990b9684f958775413)), closes [#510](https://github.com/yuzheng14/covro/issues/510)
* **preview:** play local audio links and attachments in conversations ([#513](https://github.com/yuzheng14/covro/issues/513)) ([573ba2a](https://github.com/yuzheng14/covro/commit/573ba2a1bb883837eefba8c74a786ab1fe84235d)), closes [#494](https://github.com/yuzheng14/covro/issues/494)
* **preview:** read Markdown from verified Codex Skill directories ([#515](https://github.com/yuzheng14/covro/issues/515)) ([0c00c39](https://github.com/yuzheng14/covro/commit/0c00c39e75b9a8db8bdc67e552ce49358cc74f0c)), closes [#498](https://github.com/yuzheng14/covro/issues/498)
* **shortcuts:** customize new session and free-text answer shortcuts ([#514](https://github.com/yuzheng14/covro/issues/514)) ([fed9a1d](https://github.com/yuzheng14/covro/commit/fed9a1ddd8dce88e6366ac56ee725742457fb76c)), closes [#257](https://github.com/yuzheng14/covro/issues/257)


### Bug Fixes

* **conversation:** show copy controls for local directory links ([#517](https://github.com/yuzheng14/covro/issues/517)) ([a1226c7](https://github.com/yuzheng14/covro/commit/a1226c7bdedf2f0aae964e1ab591f161487e9f44))
* **settings:** clarify file preview access with visual mode selection ([#519](https://github.com/yuzheng14/covro/issues/519)) ([d0a3da1](https://github.com/yuzheng14/covro/commit/d0a3da1fa04261257cb2b28160863393d746eee9))
* **settings:** keep theme previews within their rounded frames ([#511](https://github.com/yuzheng14/covro/issues/511)) ([d20a58e](https://github.com/yuzheng14/covro/commit/d20a58e899206ec9e1f794d8bf3138cd8b3ee617))

## [0.22.0](https://github.com/yuzheng14/covro/compare/v0.21.0...v0.22.0) (2026-12-13)


### Features

* **approvals:** review pending requests across sessions ([#507](https://github.com/yuzheng14/covro/issues/507)) ([bebdffc](https://github.com/yuzheng14/covro/commit/bebdffc02fb9cb09ccf0d8426391e816e1a9b880)), closes [#501](https://github.com/yuzheng14/covro/issues/501)
* **conversation:** copy local file paths without opening previews ([#505](https://github.com/yuzheng14/covro/issues/505)) ([e474a14](https://github.com/yuzheng14/covro/commit/e474a144ddfe1a15098fd2c076de68fd3681f117)), closes [#495](https://github.com/yuzheng14/covro/issues/495)
* **mcp:** create unassigned sessions with an explicit null project ID ([#503](https://github.com/yuzheng14/covro/issues/503)) ([b058568](https://github.com/yuzheng14/covro/commit/b058568c54336ee5f211136ec09426ddc819e13f)), closes [#493](https://github.com/yuzheng14/covro/issues/493)
* **notifications:** mute automatic alerts per session ([#504](https://github.com/yuzheng14/covro/issues/504)) ([0bab9ad](https://github.com/yuzheng14/covro/commit/0bab9adc672279f39f2abd8e9a5445c35c9fb1b4)), closes [#492](https://github.com/yuzheng14/covro/issues/492)
* **settings:** separate browser preferences from new session defaults and warn before discarding unsaved changes ([#497](https://github.com/yuzheng14/covro/pull/497)) ([9f9222b](https://github.com/yuzheng14/covro/commit/9f9222b941a35643c6ea8d550a88ffd76b8a9c32))
* **settings:** review service changes by activation time ([#499](https://github.com/yuzheng14/covro/issues/499)) ([9c1292b](https://github.com/yuzheng14/covro/commit/9c1292bfc04bf7dab9bc1179e879793fe53aadd0))
* **updates:** show the restart target and separate plans from preferences ([#496](https://github.com/yuzheng14/covro/issues/496)) ([bf8b7e2](https://github.com/yuzheng14/covro/commit/bf8b7e256bed5ee2786087d640e3bac8f66697a3))


### Bug Fixes

* **conversation:** distinguish pending approvals from questions ([#502](https://github.com/yuzheng14/covro/issues/502)) ([076be62](https://github.com/yuzheng14/covro/commit/076be62e596c301173a2588980d0c8d7fbfaf5cf)), closes [#482](https://github.com/yuzheng14/covro/issues/482)
* **conversation:** put the copy icon before the file path ([#508](https://github.com/yuzheng14/covro/issues/508)) ([1271348](https://github.com/yuzheng14/covro/commit/1271348bb1695640f650066bb0b3f6c3d717964d))
* **updates:** select the newest release verified for the restart Codex CLI ([#506](https://github.com/yuzheng14/covro/issues/506)) ([5b620ae](https://github.com/yuzheng14/covro/commit/5b620aefcc5d0d0b3f6fca7ae2e71aae35fe08ae)), closes [#490](https://github.com/yuzheng14/covro/issues/490)

## [0.21.0](https://github.com/yuzheng14/covro/compare/v0.20.0...v0.21.0) (2026-12-13)


### Features

* **conversation:** collapse long user messages by default ([#486](https://github.com/yuzheng14/covro/issues/486)) ([72e3d2d](https://github.com/yuzheng14/covro/commit/72e3d2d23458034cc7778e20fe675551aa5d930d)), closes [#479](https://github.com/yuzheng14/covro/issues/479)
* **mcp:** notify users from running sessions ([#484](https://github.com/yuzheng14/covro/issues/484)) ([3248d75](https://github.com/yuzheng14/covro/commit/3248d75fba99d6585631e1695d03bbf26a6cedd6)), closes [#476](https://github.com/yuzheng14/covro/issues/476)
* **mcp:** resume sessions after scheduled restarts ([#483](https://github.com/yuzheng14/covro/issues/483)) ([4dadc5c](https://github.com/yuzheng14/covro/commit/4dadc5c1071e9743a6299aea03bcb82059324cab)), closes [#481](https://github.com/yuzheng14/covro/issues/481)


### Bug Fixes

* **codex:** validate Codex CLI 0.177.3 compatibility ([#488](https://github.com/yuzheng14/covro/issues/488)) ([9fcdeed](https://github.com/yuzheng14/covro/commit/9fcdeed2a6fc1b8fcb0a9ff06ab2828ac9f0e0a1))
* **codex:** validate Codex CLI 0.177.4 compatibility ([#491](https://github.com/yuzheng14/covro/issues/491)) ([7f39a8a](https://github.com/yuzheng14/covro/commit/7f39a8a72b9f00af041566d62288d51c3d614783))
* **conversation:** show sender titles on incoming Agent messages ([#485](https://github.com/yuzheng14/covro/issues/485)) ([01bedbd](https://github.com/yuzheng14/covro/commit/01bedbdcc6dbc3a88248a6831b6735842db80dfc)), closes [#477](https://github.com/yuzheng14/covro/issues/477)

## [0.20.0](https://github.com/yuzheng14/covro/compare/v0.19.0...v0.20.0) (2026-12-11)


### Features

* **codex:** validate Codex CLI 0.177.1 compatibility ([#474](https://github.com/yuzheng14/covro/issues/474)) ([7c8d685](https://github.com/yuzheng14/covro/commit/7c8d685f65d8258f24c921c43f2fc53ed7de83ed))
* **preview:** stream session video previews ([#478](https://github.com/yuzheng14/covro/issues/478)) ([8dec5e6](https://github.com/yuzheng14/covro/commit/8dec5e63bc526efd1d86e81c623394b438881e76)), closes [#475](https://github.com/yuzheng14/covro/issues/475)

## [0.19.0](https://github.com/yuzheng14/covro/compare/v0.18.0...v0.19.0) (2026-12-10)


### Features

* **mcp:** add managed session archiving ([#469](https://github.com/yuzheng14/covro/issues/469)) ([cebe975](https://github.com/yuzheng14/covro/commit/cebe975654892a6971919d90ac09cec964723ff3)), closes [#468](https://github.com/yuzheng14/covro/issues/468)
* **sidebar:** show quota with the desktop sidebar expanded ([#471](https://github.com/yuzheng14/covro/issues/471)) ([bb93a4e](https://github.com/yuzheng14/covro/commit/bb93a4e146d0a69d6d5bcae93a8719862a344a63)), closes [#466](https://github.com/yuzheng14/covro/issues/466)
* **ui:** show recipient names on outgoing agent messages ([#470](https://github.com/yuzheng14/covro/issues/470)) ([a2862e3](https://github.com/yuzheng14/covro/commit/a2862e31d653c6fc7dbd2d29d23a4b0c9c55f1e0)), closes [#467](https://github.com/yuzheng14/covro/issues/467)

## [0.18.0](https://github.com/yuzheng14/covro/compare/v0.17.0...v0.18.0) (2026-12-10)


### Features

* **mcp:** discover accessible Covro sessions ([#465](https://github.com/yuzheng14/covro/issues/465)) ([227432c](https://github.com/yuzheng14/covro/commit/227432c81868244e7c1a05de93932c94bf52d8f9))
* **mcp:** expose direct messages to managed sessions ([#460](https://github.com/yuzheng14/covro/issues/460)) ([57f09bb](https://github.com/yuzheng14/covro/commit/57f09bbb0f20ab9c40ed75cc07c6fb6a80e77f20))
* **preview:** support Codex generated images ([#458](https://github.com/yuzheng14/covro/issues/458)) ([fd1c188](https://github.com/yuzheng14/covro/commit/fd1c1889e087a8f5b6382a27a97c38880c2d26e3)), closes [#443](https://github.com/yuzheng14/covro/issues/443)
* **projects:** move GitHub links to project headings ([#455](https://github.com/yuzheng14/covro/issues/455)) ([5336497](https://github.com/yuzheng14/covro/commit/53364970ee1b351a084547c191d87f33487b31b6)), closes [#451](https://github.com/yuzheng14/covro/issues/451)
* **session:** persist and deliver directed agent messages ([#459](https://github.com/yuzheng14/covro/issues/459)) ([070f855](https://github.com/yuzheng14/covro/commit/070f855c3dc0132356422c6dd39dd7b0cf833cec))
* **sessions:** block archiving while scheduled loops are active ([#456](https://github.com/yuzheng14/covro/issues/456)) ([f66f112](https://github.com/yuzheng14/covro/commit/f66f112882bc59d196a1b9e3a613dc8c175f3867)), closes [#452](https://github.com/yuzheng14/covro/issues/452)
* **sidebar:** show remaining quota in the collapsed rail ([#457](https://github.com/yuzheng14/covro/issues/457)) ([de32775](https://github.com/yuzheng14/covro/commit/de32775338739d504f767578ae0baf4d43c100d3)), closes [#441](https://github.com/yuzheng14/covro/issues/441)
* **ui:** show agent message provenance in conversation history ([#461](https://github.com/yuzheng14/covro/issues/461)) ([d49f26b](https://github.com/yuzheng14/covro/commit/d49f26b1e9d15896e857946b9eac2249f8ff6a12)), closes [#453](https://github.com/yuzheng14/covro/issues/453)


### Bug Fixes

* **account:** prioritize remaining quota in usage cards ([#454](https://github.com/yuzheng14/covro/issues/454)) ([98293fd](https://github.com/yuzheng14/covro/commit/98293fddcc44716fb963951ffed056510202de41)), closes [#440](https://github.com/yuzheng14/covro/issues/440)

## [0.17.0](https://github.com/yuzheng14/covro/compare/v0.16.0...v0.17.0) (2026-12-09)


### Features

* **codex:** validate Codex CLI 0.173.0 compatibility ([#442](https://github.com/yuzheng14/covro/issues/442)) ([9c05347](https://github.com/yuzheng14/covro/commit/9c0534740fa2cefb4e2520afc29437ce86f22017)), closes [#438](https://github.com/yuzheng14/covro/issues/438)
* **codex:** validate Codex CLI 0.174.0 compatibility ([#446](https://github.com/yuzheng14/covro/issues/446)) ([e5cc861](https://github.com/yuzheng14/covro/commit/e5cc861262cb7540f6c2c0354dce0bf5bc3a3e0c)), closes [#445](https://github.com/yuzheng14/covro/issues/445)
* **codex:** validate Codex CLI 0.175.0 compatibility ([#448](https://github.com/yuzheng14/covro/issues/448)) ([22bf317](https://github.com/yuzheng14/covro/commit/22bf317be8e710b4776d3d675aa1bf6438e7772e))


### Bug Fixes

* **cli:** support short and command-specific help ([#433](https://github.com/yuzheng14/covro/issues/433)) ([294ff88](https://github.com/yuzheng14/covro/commit/294ff8828ab8b8efe46d848d6b52b18a3f7f63c5)), closes [#391](https://github.com/yuzheng14/covro/issues/391)
* **codex:** display provider spend units and uncapped limits ([#449](https://github.com/yuzheng14/covro/issues/449)) ([71bb273](https://github.com/yuzheng14/covro/commit/71bb2736c93f2cec75acd0e55ff1f8ff2518ee2b)), closes [#447](https://github.com/yuzheng14/covro/issues/447)
* **sidebar:** center the project disclosure chevron ([#432](https://github.com/yuzheng14/covro/issues/432)) ([6cadcd2](https://github.com/yuzheng14/covro/commit/6cadcd29af5c0b445bed6df12c3f1e2bc232f9e7)), closes [#431](https://github.com/yuzheng14/covro/issues/431)

## [0.16.0](https://github.com/yuzheng14/covro/compare/v0.15.0...v0.16.0) (2026-11-30)


### Features

* **markdown:** highlight fenced code blocks ([#429](https://github.com/yuzheng14/covro/issues/429)) ([4f4b4eb](https://github.com/yuzheng14/covro/commit/4f4b4eb5af1ad09a9b1a7cabd20638ccf6fce3fb)), closes [#425](https://github.com/yuzheng14/covro/issues/425)
* **settings:** support GitHub CLI release note queries ([#427](https://github.com/yuzheng14/covro/issues/427)) ([a5989a9](https://github.com/yuzheng14/covro/commit/a5989a96677c6618deb1ac5c686aaa8152d2f104)), closes [#424](https://github.com/yuzheng14/covro/issues/424)
* **sidebar:** collapse project session lists ([#428](https://github.com/yuzheng14/covro/issues/428)) ([fff7f13](https://github.com/yuzheng14/covro/commit/fff7f136f4b71e700d81e94b18aa38b68644ac7e)), closes [#422](https://github.com/yuzheng14/covro/issues/422)


### Bug Fixes

* **updates:** use a switch for idle automatic updates ([#426](https://github.com/yuzheng14/covro/issues/426)) ([e8785b4](https://github.com/yuzheng14/covro/commit/e8785b460dc7a800137710b9e2855a0bd334234e)), closes [#393](https://github.com/yuzheng14/covro/issues/393)

## [0.15.0](https://github.com/yuzheng14/covro/compare/v0.14.0...v0.15.0) (2026-11-28)


### Features

* **automation:** manage session loops through Covro MCP ([#418](https://github.com/yuzheng14/covro/issues/418)) ([52eacf7](https://github.com/yuzheng14/covro/commit/52eacf77d34a3c32b6c48ee77ff526f954d3b91e)), closes [#387](https://github.com/yuzheng14/covro/issues/387)
* **conversation:** render inline Visualize artifacts ([#421](https://github.com/yuzheng14/covro/issues/421)) ([ef3aa77](https://github.com/yuzheng14/covro/commit/ef3aa77b1c9144cbca3add6b53afb3513f40060f))


### Bug Fixes

* **composer:** unify mobile send and interrupt buttons ([#415](https://github.com/yuzheng14/covro/issues/415)) ([40a850f](https://github.com/yuzheng14/covro/commit/40a850fd5ec1cceaf257f23917ffb1982df64ec0)), closes [#377](https://github.com/yuzheng14/covro/issues/377)
* **conversation:** render browser completion summaries ([#419](https://github.com/yuzheng14/covro/issues/419)) ([9f65cc7](https://github.com/yuzheng14/covro/commit/9f65cc73207fa1218b9a84b3c5f13be2d0dc89e0))
* **header:** theme the compact actions menu ([#413](https://github.com/yuzheng14/covro/issues/413)) ([3c8e5f0](https://github.com/yuzheng14/covro/commit/3c8e5f07c85acf7fe1411160d7b95f84631766c5)), closes [#410](https://github.com/yuzheng14/covro/issues/410)
* **history:** query archive state by indexed thread ID ([#417](https://github.com/yuzheng14/covro/issues/417)) ([c7da738](https://github.com/yuzheng14/covro/commit/c7da738f6befac5120a53f557f0a6acf88fb300e))
* **history:** recover when Codex pagination is unavailable ([#420](https://github.com/yuzheng14/covro/issues/420)) ([2aed7cb](https://github.com/yuzheng14/covro/commit/2aed7cbb1728c2d1f6da662751b78bde5a027022))
* **questions:** allow consecutive optimistic skips ([#416](https://github.com/yuzheng14/covro/issues/416)) ([91578af](https://github.com/yuzheng14/covro/commit/91578af86d69fd7a8494b06bcf1439b931fbe998)), closes [#409](https://github.com/yuzheng14/covro/issues/409)
* **questions:** defer pending history discovery until requested ([#411](https://github.com/yuzheng14/covro/issues/411)) ([4c806b1](https://github.com/yuzheng14/covro/commit/4c806b1616ce0885d45023388f5fa6882bada2ee))
* **ui:** unify permission mode selectors ([#414](https://github.com/yuzheng14/covro/issues/414)) ([04df366](https://github.com/yuzheng14/covro/commit/04df366b3c8861372cbb11b9d0bad34dbd715aca)), closes [#396](https://github.com/yuzheng14/covro/issues/396)

## [0.14.0](https://github.com/yuzheng14/covro/compare/v0.13.0...v0.14.0) (2026-11-26)


### Features

* **automation:** add adaptive session loops ([#408](https://github.com/yuzheng14/covro/issues/408)) ([3fcf444](https://github.com/yuzheng14/covro/commit/3fcf444800de431a1f0f918b93905ea82906853c)), closes [#386](https://github.com/yuzheng14/covro/issues/386)
* **automation:** surface session loops in the Tasks panel ([#403](https://github.com/yuzheng14/covro/issues/403)) ([5c8c82c](https://github.com/yuzheng14/covro/commit/5c8c82cd1a57af74874ac4fa24c6e19dce9a4e44)), closes [#398](https://github.com/yuzheng14/covro/issues/398)
* **diagnostics:** add one-click copy for upgrade failures ([#402](https://github.com/yuzheng14/covro/issues/402)) ([ffb16be](https://github.com/yuzheng14/covro/commit/ffb16beab6ecc82baf0bf878a83e255df4b92948)), closes [#392](https://github.com/yuzheng14/covro/issues/392)
* **questions:** open pending questions from the conversation header ([#405](https://github.com/yuzheng14/covro/issues/405)) ([232b5ee](https://github.com/yuzheng14/covro/commit/232b5ee75c45dfd023bc14d8dca98857f9c0c447)), closes [#397](https://github.com/yuzheng14/covro/issues/397)


### Bug Fixes

* **history:** decouple execution recovery from snapshots ([#399](https://github.com/yuzheng14/covro/issues/399)) ([d1226d5](https://github.com/yuzheng14/covro/commit/d1226d5b4f9deab6daa10f07495b9a495e73b678))
* **history:** page snapshots and defer stored tool output ([#400](https://github.com/yuzheng14/covro/issues/400)) ([d84352b](https://github.com/yuzheng14/covro/commit/d84352b668a8663bf6947991d46822e38ff15e2f))
* **sidebar:** sync completion reads across browsers ([#381](https://github.com/yuzheng14/covro/issues/381)) ([0c646f7](https://github.com/yuzheng14/covro/commit/0c646f7586e50f0c93bcbde565f152b983cfec9c))
* **updates:** allow manual checks while waiting for idle ([#404](https://github.com/yuzheng14/covro/issues/404)) ([ec673bd](https://github.com/yuzheng14/covro/commit/ec673bd9a3c67bd673ad632cbedb5b8788d48284)), closes [#390](https://github.com/yuzheng14/covro/issues/390)

## [0.13.0](https://github.com/yuzheng14/covro/compare/v0.12.0...v0.13.0) (2026-11-25)


### Features

* **automation:** add fixed-interval session loops ([#389](https://github.com/yuzheng14/covro/issues/389)) ([32e22d4](https://github.com/yuzheng14/covro/commit/32e22d4be82caca9ccc6c25431fc88f0744746af)), closes [#345](https://github.com/yuzheng14/covro/issues/345)
* **settings:** add appearance controls, AI defaults, and global instructions ([#361](https://github.com/yuzheng14/covro/issues/361)) ([2b85533](https://github.com/yuzheng14/covro/commit/2b85533a15c1e7b3be73623900ab3d637ff5a0db))


### Bug Fixes

* **header:** adapt actions to available conversation width ([#379](https://github.com/yuzheng14/covro/issues/379)) ([027b927](https://github.com/yuzheng14/covro/commit/027b927ba6d9f99cef6d4cfe4fd5369da6a2c98d)), closes [#373](https://github.com/yuzheng14/covro/issues/373)
* **mobile:** anchor the composer to the visible viewport ([#378](https://github.com/yuzheng14/covro/issues/378)) ([50d58d0](https://github.com/yuzheng14/covro/commit/50d58d0a363beace8fdc712e96a18aee0b7a2333)), closes [#372](https://github.com/yuzheng14/covro/issues/372)


### Performance Improvements

* **session:** defer Git checkout discovery during session reads ([#382](https://github.com/yuzheng14/covro/issues/382)) ([f952cc4](https://github.com/yuzheng14/covro/commit/f952cc462095e3f4e554630765ee2928db6f5c81))
* **session:** reduce work on initial history reads ([#383](https://github.com/yuzheng14/covro/issues/383)) ([9ae9986](https://github.com/yuzheng14/covro/commit/9ae9986143a02e23a6a92b40a00da9a3167f91f2))
* **workspace:** prioritize session lists during startup ([#384](https://github.com/yuzheng14/covro/issues/384)) ([62aeb1b](https://github.com/yuzheng14/covro/commit/62aeb1b4b88cdc5a0f7fcb2fd634c7f7d7fb2cf7))

## [Unreleased]

### Added

- Edit the connected Codex environment’s global AGENTS.md from Settings, with conflict detection and active-override notices.

- Configure default permission mode, model, and reasoning effort for new conversations in Settings, with model-aware options and concurrent-edit detection. Existing conversations keep their settings.

### Changed

- Organize Settings into General, AI configuration, Account, and Service & data, with sidebar navigation on desktop, category navigation on mobile, and editors inside one window with unsaved-change protection.

### Fixed

- Preserve readable Max and Ultra reasoning controls and highlighted menu options in dark mode.

- Keep permissions undetermined when named profiles and legacy sandbox settings coexist, so new conversations cannot be labeled read-only from an inactive profile.
- Show the computed unknown permission label in the composer instead of replacing it with a generic placeholder.
- Read global default model choices from the current provider on the verified Codex version instead of using the startup catalog.

- Validate new-conversation defaults against the global Codex provider and await model capability checks before writing configuration.

- Keep session-default saves out of persistent task tracking so a lost acknowledgement cannot block backups or updates. Reload configuration to confirm an uncertain result without resubmitting the write.

- Align the appearance selector typography and controls with the language selector on desktop and mobile.
- Improve technical error detail contrast and text size in dark mode.

## [0.12.0](https://github.com/yuzheng14/covro/compare/v0.11.0...v0.12.0) (2026-11-24)


### Features

* **codex:** validate Codex CLI 0.172.0 compatibility ([#375](https://github.com/yuzheng14/covro/issues/375)) ([e0fc768](https://github.com/yuzheng14/covro/commit/e0fc7680e1bb8c3c2c385f3709063922a258664c)), closes [#374](https://github.com/yuzheng14/covro/issues/374)
* **service:** restart the managed Covro daemon when idle ([#369](https://github.com/yuzheng14/covro/issues/369)) ([fd643a7](https://github.com/yuzheng14/covro/commit/fd643a7fc33e7497634f2696aa26c847297c7a64))
* **settings:** expose and track manual service restarts ([#370](https://github.com/yuzheng14/covro/issues/370)) ([78cb9e9](https://github.com/yuzheng14/covro/commit/78cb9e96d31fd2a40c7fddfa07221c6e73defdf2)), closes [#362](https://github.com/yuzheng14/covro/issues/362)


### Bug Fixes

* **backups:** compact the source database before snapshots ([#365](https://github.com/yuzheng14/covro/issues/365)) ([c6ad918](https://github.com/yuzheng14/covro/commit/c6ad91867207a2416905b22d3140750b88655c0e))
* **mobile:** compact the conversation header ([#368](https://github.com/yuzheng14/covro/issues/368)) ([7bd0d85](https://github.com/yuzheng14/covro/commit/7bd0d853c7dad0f6b305ee0be7fa6abd6a9dbe94)), closes [#363](https://github.com/yuzheng14/covro/issues/363)


### Performance Improvements

* **session:** keep background conversations synchronized ([#367](https://github.com/yuzheng14/covro/issues/367)) ([99bf924](https://github.com/yuzheng14/covro/commit/99bf9249b012a3c57e27cf3b4b3a65dc090c837b)), closes [#364](https://github.com/yuzheng14/covro/issues/364)

## [0.11.0](https://github.com/yuzheng14/covro/compare/v0.10.0...v0.11.0) (2026-11-20)


### Features

* **codex:** validate Codex CLI 0.171.0 compatibility ([#359](https://github.com/yuzheng14/covro/issues/359)) ([2bdcf29](https://github.com/yuzheng14/covro/commit/2bdcf29bee42d5e0c21b82335a2eb07d11baddce)), closes [#351](https://github.com/yuzheng14/covro/issues/351)
* **tasks:** run Git clones in the background ([#353](https://github.com/yuzheng14/covro/issues/353)) ([ae9a2e0](https://github.com/yuzheng14/covro/commit/ae9a2e01695122621a7c682219c7e59e62fe6720)), closes [#349](https://github.com/yuzheng14/covro/issues/349)


### Bug Fixes

* **codex:** disable agents in isolated helper sessions ([#356](https://github.com/yuzheng14/covro/issues/356)) ([615f25e](https://github.com/yuzheng14/covro/commit/615f25ed333d78a290c4eff6ca78bc4b107e7fc2))
* **codex:** retain answer moderation and canonical account identity ([#357](https://github.com/yuzheng14/covro/issues/357)) ([bdf7e95](https://github.com/yuzheng14/covro/commit/bdf7e95fc371faa16acc896e847d787b065cc326))
* **codex:** scope model choices to each session provider ([#355](https://github.com/yuzheng14/covro/issues/355)) ([23e7d50](https://github.com/yuzheng14/covro/commit/23e7d500993f07d9328ddcc282cf0888ecf1fd34))
* **mermaid:** align diagrams with the application theme ([#352](https://github.com/yuzheng14/covro/issues/352)) ([9c0b604](https://github.com/yuzheng14/covro/commit/9c0b6043764b9d063b740517feeb8babc74fa29b)), closes [#298](https://github.com/yuzheng14/covro/issues/298)
* **prompt:** restore tooltip arrows and clarify error-state positioning ([#354](https://github.com/yuzheng14/covro/issues/354)) ([7d50e11](https://github.com/yuzheng14/covro/commit/7d50e11ad66a7485c05d8088eed47cc1baad45b1)), closes [#304](https://github.com/yuzheng14/covro/issues/304)

## [0.10.0](https://github.com/yuzheng14/covro/compare/v0.9.0...v0.10.0) (2026-11-13)


### Features

* **preview:** adapt Vite resources and controlled HMR paths ([#344](https://github.com/yuzheng14/covro/issues/344)) ([0071e04](https://github.com/yuzheng14/covro/commit/0071e0457de5ebb01c7471d4c2a773f1ad765811))
* **preview:** add session controls and isolated preview guides ([#346](https://github.com/yuzheng14/covro/issues/346)) ([7ca04a0](https://github.com/yuzheng14/covro/commit/7ca04a048a435696e3393f74d15037f214ad9614)), closes [#334](https://github.com/yuzheng14/covro/issues/334)
* **preview:** authorize and isolate registered service traffic ([#343](https://github.com/yuzheng14/covro/issues/343)) ([61c1e7e](https://github.com/yuzheng14/covro/commit/61c1e7eafed0b912c8ca679e9eab736eff53803d))
* **preview:** discover session-owned development services ([#341](https://github.com/yuzheng14/covro/issues/341)) ([c9aa817](https://github.com/yuzheng14/covro/commit/c9aa817fa00d4421784f2fb521ad8a63b602c72e))
* **preview:** support Windows service discovery and safe previews ([#348](https://github.com/yuzheng14/covro/issues/348)) ([08fba1f](https://github.com/yuzheng14/covro/commit/08fba1f9ec74a7ec6cf2e6ced6740217fd8cfc6e)), closes [#334](https://github.com/yuzheng14/covro/issues/334)


### Bug Fixes

* **codex:** preserve MCP transports in temporary threads ([#337](https://github.com/yuzheng14/covro/issues/337)) ([0ce65cc](https://github.com/yuzheng14/covro/commit/0ce65cc254df93c80ce470033551bf6a39a9651d))
* **images:** remove attachment count and size limits ([#350](https://github.com/yuzheng14/covro/issues/350)) ([ae75d0f](https://github.com/yuzheng14/covro/commit/ae75d0f91ce7bd67d8e4ebd4e121174a73c7052f))
* **session:** make submission recovery actionable ([#342](https://github.com/yuzheng14/covro/issues/342)) ([1ab7435](https://github.com/yuzheng14/covro/commit/1ab74353ce186199b25791816bcbdd12ebca6570)), closes [#326](https://github.com/yuzheng14/covro/issues/326)
* **updates:** refresh automatic update targets while waiting for idle ([#339](https://github.com/yuzheng14/covro/issues/339)) ([7114f5f](https://github.com/yuzheng14/covro/commit/7114f5f7a97272c7f73a08afcd71101aa299cbb2)), closes [#325](https://github.com/yuzheng14/covro/issues/325)
* **updates:** validate Codex from the restart environment ([#340](https://github.com/yuzheng14/covro/issues/340)) ([76b502d](https://github.com/yuzheng14/covro/commit/76b502d2f29b1f4133150789481a00e06fe241bc)), closes [#335](https://github.com/yuzheng14/covro/issues/335)

## [0.9.0](https://github.com/yuzheng14/covro/compare/v0.8.0...v0.9.0) (2026-11-10)


### Features

* **codex:** require one-time human command approval ([#331](https://github.com/yuzheng14/covro/issues/331)) ([6fdaf54](https://github.com/yuzheng14/covro/commit/6fdaf5429088afb7976568f4ed4fb447e70a5f91)), closes [#327](https://github.com/yuzheng14/covro/issues/327)
* **codex:** verify compatibility with CLI 0.167.0 ([#330](https://github.com/yuzheng14/covro/issues/330)) ([1078ad1](https://github.com/yuzheng14/covro/commit/1078ad19f4c2961da4715b1282c573178a657040)), closes [#327](https://github.com/yuzheng14/covro/issues/327)
* **composer:** reference workspace files with @ ([#319](https://github.com/yuzheng14/covro/issues/319)) ([c68972b](https://github.com/yuzheng14/covro/commit/c68972bda713606eab5e8ec5667fc592e8134fe1)), closes [#265](https://github.com/yuzheng14/covro/issues/265)
* **logging:** add log queries and operational diagnostics ([#323](https://github.com/yuzheng14/covro/issues/323)) ([9bb5d26](https://github.com/yuzheng14/covro/commit/9bb5d263758e0991001e919eae918c9d6b7af76a))
* **logging:** add private structured logs with bounded rotation ([#321](https://github.com/yuzheng14/covro/issues/321)) ([d768c0d](https://github.com/yuzheng14/covro/commit/d768c0d56f0ae6eff64e8751c0a6015b5fe6b082))
* **logging:** trace requests and Codex background jobs ([#322](https://github.com/yuzheng14/covro/issues/322)) ([c9dd68c](https://github.com/yuzheng14/covro/commit/c9dd68c685b7db22727b158c49c10d15d8d06ed3))
* **mcp:** expose managed project and session tools ([#310](https://github.com/yuzheng14/covro/issues/310)) ([97b0eb8](https://github.com/yuzheng14/covro/commit/97b0eb822f8a029aeb35f27e4f79f08ff93628df)), closes [#295](https://github.com/yuzheng14/covro/issues/295)
* **questions:** skip native input and persist ended tracking ([#318](https://github.com/yuzheng14/covro/issues/318)) ([8b13d8f](https://github.com/yuzheng14/covro/commit/8b13d8fbecfa3f725260ad5838fff190cede5525)), closes [#302](https://github.com/yuzheng14/covro/issues/302)
* **sessions:** create managed sessions with an initial prompt ([#309](https://github.com/yuzheng14/covro/issues/309)) ([e01b7d7](https://github.com/yuzheng14/covro/commit/e01b7d74cd51678ff28aeeedd4917fd5b9bb3469))


### Bug Fixes

* **chat:** complete jumps before applying streamed updates ([#328](https://github.com/yuzheng14/covro/issues/328)) ([83a0c95](https://github.com/yuzheng14/covro/commit/83a0c95c7e042765158ff887960ca04a8fbe859d))
* **chat:** persist user messages until native confirmation ([#314](https://github.com/yuzheng14/covro/issues/314)) ([999dea7](https://github.com/yuzheng14/covro/commit/999dea76b6c26f3b7df20c49d0dd1061e2727495))
* **chat:** show submitted prompts during context compaction ([#315](https://github.com/yuzheng14/covro/issues/315)) ([3d0b586](https://github.com/yuzheng14/covro/commit/3d0b586f8340f59b0e010e354f6f20787b2d6c83)), closes [#313](https://github.com/yuzheng14/covro/issues/313)
* **ci:** stabilize archive E2E setup and retain diagnostics ([#336](https://github.com/yuzheng14/covro/issues/336)) ([305afbf](https://github.com/yuzheng14/covro/commit/305afbfd6ac1769f972cff6661df709e05b48451))
* **codex:** preserve history across provider changes ([#332](https://github.com/yuzheng14/covro/issues/332)) ([570d779](https://github.com/yuzheng14/covro/commit/570d779152b5ac194f87b2843db34446beebfa3c)), closes [#327](https://github.com/yuzheng14/covro/issues/327)
* **sidebar:** deduplicate waiting input indicators ([#320](https://github.com/yuzheng14/covro/issues/320)) ([0be9354](https://github.com/yuzheng14/covro/commit/0be9354c358b02064539eabf6c17e0439d75abbc))
* **sidebar:** keep long title tooltips from blocking navigation ([#317](https://github.com/yuzheng14/covro/issues/317)) ([cfcc456](https://github.com/yuzheng14/covro/commit/cfcc45651d7701d46228d045142ced6a284df881))

## [0.8.0](https://github.com/yuzheng14/covro/compare/v0.7.0...v0.8.0) (2026-11-03)


### Features

* **codex:** support CLI 0.166.0 ([#305](https://github.com/yuzheng14/covro/issues/305)) ([9a823d7](https://github.com/yuzheng14/covro/commit/9a823d79a584b119877e42ddff74e87dbee91329)), closes [#301](https://github.com/yuzheng14/covro/issues/301)
* **composer:** show context usage and compact session controls ([#308](https://github.com/yuzheng14/covro/issues/308)) ([9f29a38](https://github.com/yuzheng14/covro/commit/9f29a388180168f491c6f45a07d5d13ad6e4d65e)), closes [#266](https://github.com/yuzheng14/covro/issues/266)
* **questions:** render Markdown in async prompts and replies ([#306](https://github.com/yuzheng14/covro/issues/306)) ([0c33854](https://github.com/yuzheng14/covro/commit/0c338542db09a1b9b90541c75a8b0df6052bcf49)), closes [#301](https://github.com/yuzheng14/covro/issues/301)
* **session:** adjust settings while tasks are running ([#294](https://github.com/yuzheng14/covro/issues/294)) ([543186f](https://github.com/yuzheng14/covro/commit/543186f9ef47e5c173cdfc9dc569f3e09882ea75)), closes [#271](https://github.com/yuzheng14/covro/issues/271)

## [0.7.0](https://github.com/yuzheng14/covro/compare/v0.6.0...v0.7.0) (2026-10-28)


### Features

* **composer:** bind explicit skill references to native inputs ([#296](https://github.com/yuzheng14/covro/issues/296)) ([eb0ef57](https://github.com/yuzheng14/covro/commit/eb0ef57e414f776adeb53a7c10593434bb779c39)), closes [#264](https://github.com/yuzheng14/covro/issues/264)
* **runtime:** verify Node environments and persist managed launch sources ([#291](https://github.com/yuzheng14/covro/issues/291)) ([f2d96f3](https://github.com/yuzheng14/covro/commit/f2d96f39695e400917704cd38dbc5764fa96471a)), closes [#281](https://github.com/yuzheng14/covro/issues/281)
* **skills:** browse and search server-discovered workspace skills ([#289](https://github.com/yuzheng14/covro/issues/289)) ([8933dc0](https://github.com/yuzheng14/covro/commit/8933dc03cd8bbbafa6d7f5679e7bf6848b6176f9)), closes [#263](https://github.com/yuzheng14/covro/issues/263)
* **ui:** show account quotas and reset times ([#290](https://github.com/yuzheng14/covro/issues/290)) ([92e71e8](https://github.com/yuzheng14/covro/commit/92e71e8faf24e938ae917e7d508cb9721dcb824e)), closes [#267](https://github.com/yuzheng14/covro/issues/267)


### Bug Fixes

* **ci:** cache E2E system packages and Chromium ([#299](https://github.com/yuzheng14/covro/issues/299)) ([d1426c0](https://github.com/yuzheng14/covro/commit/d1426c0109d313fcd6c7e279431e942ed9312f63))
* **notifications:** support mobile delivery with a service worker ([#287](https://github.com/yuzheng14/covro/issues/287)) ([f75d330](https://github.com/yuzheng14/covro/commit/f75d33048937ff03e7fbbd80c30dd8896ac86ab2)), closes [#284](https://github.com/yuzheng14/covro/issues/284)
* **realtime:** preserve full history with incremental synchronization ([#286](https://github.com/yuzheng14/covro/issues/286)) ([40212af](https://github.com/yuzheng14/covro/commit/40212af379d9ff2f23272e5d28ae0d724f2c377b)), closes [#285](https://github.com/yuzheng14/covro/issues/285)
* **ui:** show unanswered async questions beside session titles ([#300](https://github.com/yuzheng14/covro/issues/300)) ([b59f1ff](https://github.com/yuzheng14/covro/commit/b59f1ff9485b0c6100e10148348cb3571332fa65))
* **updates:** migrate managed upgrades to the default Node environment ([#292](https://github.com/yuzheng14/covro/issues/292)) ([eee1b55](https://github.com/yuzheng14/covro/commit/eee1b55adf6ef53242cc7325e598df2221b58e2a)), closes [#281](https://github.com/yuzheng14/covro/issues/281)

## [0.6.0](https://github.com/yuzheng14/covro/compare/v0.5.0...v0.6.0) (2026-10-27)


### Features

* **approve:** authorize recorded guardian denials once ([#276](https://github.com/yuzheng14/covro/issues/276)) ([efe3e5d](https://github.com/yuzheng14/covro/commit/efe3e5df6bf4027fc2fbd059739c3b5469e0fbe2)), closes [#69](https://github.com/yuzheng14/covro/issues/69)
* **composer:** add mobile image uploads and unified model settings ([#261](https://github.com/yuzheng14/covro/issues/261)) ([36949e7](https://github.com/yuzheng14/covro/commit/36949e793b9536e167ae4a1c9e40d19c1e100c4f))
* **diff:** inspect bounded Git changes in the workspace ([#275](https://github.com/yuzheng14/covro/issues/275)) ([3ffaa20](https://github.com/yuzheng14/covro/commit/3ffaa20ade199351e4059f5bf42256dffbb3ff75)), closes [#69](https://github.com/yuzheng14/covro/issues/69)
* **goal:** manage native goals and track automatic continuations ([#278](https://github.com/yuzheng14/covro/issues/278)) ([3b17ac1](https://github.com/yuzheng14/covro/commit/3b17ac18b601305009e207942b4b9c884d91863c)), closes [#69](https://github.com/yuzheng14/covro/issues/69)
* **init:** generate project instructions through a guarded task ([#274](https://github.com/yuzheng14/covro/issues/274)) ([62afa98](https://github.com/yuzheng14/covro/commit/62afa98d7b9da41fc9d04e309db38135b42afbf5)), closes [#69](https://github.com/yuzheng14/covro/issues/69)
* **plan:** add native Plan mode and composer controls ([#272](https://github.com/yuzheng14/covro/issues/272)) ([040256a](https://github.com/yuzheng14/covro/commit/040256ad885a9ead4c7a74d22db9bc069cd50f6b)), closes [#69](https://github.com/yuzheng14/covro/issues/69)
* **recap:** summarize visible history in an isolated request ([#277](https://github.com/yuzheng14/covro/issues/277)) ([5f99254](https://github.com/yuzheng14/covro/commit/5f992547255dc2fa48bd6050d8cb75d8fb45aed1)), closes [#69](https://github.com/yuzheng14/covro/issues/69)
* **retry:** expose native retry attempts and capacity errors ([#262](https://github.com/yuzheng14/covro/issues/262)) ([40493b7](https://github.com/yuzheng14/covro/commit/40493b753321dc81dee411533e6f48ab2654399d))
* **retry:** recover safely from model capacity failures ([#268](https://github.com/yuzheng14/covro/issues/268)) ([d562008](https://github.com/yuzheng14/covro/commit/d562008b670dc783f50c2a56f649401796b4cca8)), closes [#256](https://github.com/yuzheng14/covro/issues/256)
* **review:** support branch commit and custom review targets ([#273](https://github.com/yuzheng14/covro/issues/273)) ([1df653c](https://github.com/yuzheng14/covro/commit/1df653c02161a48ee642556fa16183535fe15c50)), closes [#69](https://github.com/yuzheng14/covro/issues/69)
* **ui:** add keyboard submission for free-text answers ([#259](https://github.com/yuzheng14/covro/issues/259)) ([17c7564](https://github.com/yuzheng14/covro/commit/17c75640533469bd38e0a7200952c49bc3f5e0a9)), closes [#241](https://github.com/yuzheng14/covro/issues/241)
* **workspace:** open the current GitHub repository ([#260](https://github.com/yuzheng14/covro/issues/260)) ([85ae264](https://github.com/yuzheng14/covro/commit/85ae264da7c5d55a40b2355dd6549715ea082518)), closes [#253](https://github.com/yuzheng14/covro/issues/253)

## [0.5.0](https://github.com/yuzheng14/covro/compare/v0.4.0...v0.5.0) (2026-10-24)


### Features

* **codex:** support CLI 0.164.0 ([#254](https://github.com/yuzheng14/covro/issues/254)) ([cc64c0b](https://github.com/yuzheng14/covro/commit/cc64c0bb820b80a5b4ee7c54013f6ea0aa824656)), closes [#249](https://github.com/yuzheng14/covro/issues/249)
* **notifications:** notify for pending answers and approvals ([#250](https://github.com/yuzheng14/covro/issues/250)) ([d324b6f](https://github.com/yuzheng14/covro/commit/d324b6ff4e7f12366ac2caaa5b6b066e83b598ee)), closes [#248](https://github.com/yuzheng14/covro/issues/248)
* **sessions:** add a shortcut for new conversations ([#251](https://github.com/yuzheng14/covro/issues/251)) ([69f58a4](https://github.com/yuzheng14/covro/commit/69f58a4da6a4c30fc3c5ba16555f8075412efc41)), closes [#233](https://github.com/yuzheng14/covro/issues/233)


### Bug Fixes

* **ui:** unify dropdowns with shadcn Select ([#246](https://github.com/yuzheng14/covro/issues/246)) ([4556892](https://github.com/yuzheng14/covro/commit/455689264d049ec7d96e72649a869d36cc9363a3))

## [0.4.0](https://github.com/yuzheng14/covro/compare/v0.3.0...v0.4.0) (2026-10-22)


### Features

* **preview:** support TXT and common plain text files ([#237](https://github.com/yuzheng14/covro/issues/237)) ([d04a747](https://github.com/yuzheng14/covro/commit/d04a747988eb30196b1110d15c2f02f802599d12)), closes [#230](https://github.com/yuzheng14/covro/issues/230)
* **projects:** add persistent workDir defaults for project imports ([#239](https://github.com/yuzheng14/covro/issues/239)) ([019f067](https://github.com/yuzheng14/covro/commit/019f067eb708cf169852a7fcb807ad4a13fef311)), closes [#232](https://github.com/yuzheng14/covro/issues/232)
* **projects:** persist manual project ordering ([#242](https://github.com/yuzheng14/covro/issues/242)) ([69bc671](https://github.com/yuzheng14/covro/commit/69bc67167ce43aa03acef04474a88dadfc9ed78a)), closes [#223](https://github.com/yuzheng14/covro/issues/223)
* **ui:** copy command execution output ([#234](https://github.com/yuzheng14/covro/issues/234)) ([cac8a4f](https://github.com/yuzheng14/covro/commit/cac8a4f99f144332db464be03e0a063498e393d4)), closes [#224](https://github.com/yuzheng14/covro/issues/224)
* **updates:** show release notes for the selected version ([#240](https://github.com/yuzheng14/covro/issues/240)) ([58c65b3](https://github.com/yuzheng14/covro/commit/58c65b3d817993f2d4be5c17a99c0d9d47a786d6)), closes [#225](https://github.com/yuzheng14/covro/issues/225)


### Bug Fixes

* **sidebar:** simplify footer with unified settings ([#243](https://github.com/yuzheng14/covro/issues/243)) ([b96f4ec](https://github.com/yuzheng14/covro/commit/b96f4ec610c92db7e4053c111e5188ff648c0aa7)), closes [#231](https://github.com/yuzheng14/covro/issues/231)
* **ui:** preserve mobile composer newlines without sending ([#238](https://github.com/yuzheng14/covro/issues/238)) ([f086a34](https://github.com/yuzheng14/covro/commit/f086a34aedf61e9f7455ef8444476a2cc7efc805)), closes [#206](https://github.com/yuzheng14/covro/issues/206)
* **updates:** include newer stable releases in beta and dev channels ([#235](https://github.com/yuzheng14/covro/issues/235)) ([bc1cb62](https://github.com/yuzheng14/covro/commit/bc1cb6265e0c2d0c07d122a933c906c38bf7252e)), closes [#207](https://github.com/yuzheng14/covro/issues/207)


### Performance Improvements

* **preview:** reuse loaded images before background revalidation ([#245](https://github.com/yuzheng14/covro/issues/245)) ([8780e20](https://github.com/yuzheng14/covro/commit/8780e20046289352fff6d01017249b7b5ce5bbc9))
* **preview:** revalidate local image previews with ETags ([#236](https://github.com/yuzheng14/covro/issues/236)) ([407772b](https://github.com/yuzheng14/covro/commit/407772b2c17c7c2890eb7baec55a0f57ea0d05c9)), closes [#226](https://github.com/yuzheng14/covro/issues/226)

## [0.3.0](https://github.com/yuzheng14/covro/compare/v0.2.0...v0.3.0) (2026-10-21)


### Features

* **backup:** add manual snapshots and recoverable offline restore ([#215](https://github.com/yuzheng14/covro/issues/215)) ([4a2e546](https://github.com/yuzheng14/covro/commit/4a2e54616b31947dea38880d4600b025a4d6d034))
* **backup:** verify snapshots before activating upgrades ([#214](https://github.com/yuzheng14/covro/issues/214)) ([d6f33d3](https://github.com/yuzheng14/covro/commit/d6f33d37e83324c0c6d2bf136a8a979cd73be575))
* **db:** version schemas and publish database compatibility ([#213](https://github.com/yuzheng14/covro/issues/213)) ([109ab04](https://github.com/yuzheng14/covro/commit/109ab047991137bd8da293b6474ee211c9844744))
* **i18n:** add four-language translation foundation ([#212](https://github.com/yuzheng14/covro/issues/212)) ([b94fd6d](https://github.com/yuzheng14/covro/commit/b94fd6d68bf0d79aaae01f76afb998c865e796b8))
* **i18n:** support Chinese, English, Japanese and Korean ([#218](https://github.com/yuzheng14/covro/issues/218)) ([b7685c4](https://github.com/yuzheng14/covro/commit/b7685c4ac8c5daf77a98955e93439d9490c1eb78)), closes [#174](https://github.com/yuzheng14/covro/issues/174)
* **projects:** clone Git repositories when importing projects ([#221](https://github.com/yuzheng14/covro/issues/221)) ([8e16acd](https://github.com/yuzheng14/covro/commit/8e16acd25f4e19ad37973efc88cf53d2fa7416e8))
* **release:** create GitHub prereleases for Beta tags ([#227](https://github.com/yuzheng14/covro/issues/227)) ([6079a78](https://github.com/yuzheng14/covro/commit/6079a78ec6cbf0dd31ee2d2d1726beb4363c94ac))
* **release:** create GitHub prereleases for Dev packages ([#222](https://github.com/yuzheng14/covro/issues/222)) ([faf4837](https://github.com/yuzheng14/covro/commit/faf4837b714d3e4d1bd462c9b168d78798e95d2c))
* support conversations without a project ([#210](https://github.com/yuzheng14/covro/issues/210)) ([8771d56](https://github.com/yuzheng14/covro/commit/8771d56d170d1066764bcd72c3f7aa4de30a3b1c))
* **ui:** add backup progress records and recovery guidance ([#216](https://github.com/yuzheng14/covro/issues/216)) ([c4e8e35](https://github.com/yuzheng14/covro/commit/c4e8e3531db14b7889874ce1bcfa6f5754412ef9)), closes [#205](https://github.com/yuzheng14/covro/issues/205)
* **ui:** render Mermaid diagrams in conversations and Markdown previews ([#209](https://github.com/yuzheng14/covro/issues/209)) ([cf8a151](https://github.com/yuzheng14/covro/commit/cf8a151d6292cf795f14d070a7fef68219f29aa7))
* **ui:** show all snapshot files with collapsible long diffs ([#208](https://github.com/yuzheng14/covro/issues/208)) ([6aacfce](https://github.com/yuzheng14/covro/commit/6aacfce360f837a97d5299ab27742606e1c8d6ef))

## [0.2.0](https://github.com/yuzheng14/covro/compare/v0.1.0...v0.2.0) (2026-10-20)


### Features

* **cli:** diagnose running-instance GitHub credential access ([#199](https://github.com/yuzheng14/covro/issues/199)) ([9aa427a](https://github.com/yuzheng14/covro/commit/9aa427ad5b5835f1b9a5be4936bab66567655442))
* **shell:** add a project shell command execution panel ([#182](https://github.com/yuzheng14/covro/issues/182)) ([143a52a](https://github.com/yuzheng14/covro/commit/143a52af6e24e6a953ebd6cbf049a5c851e4df92))
* **ui:** add structured code previews with inline diff highlights ([#173](https://github.com/yuzheng14/covro/issues/173)) ([e8ff82d](https://github.com/yuzheng14/covro/commit/e8ff82d66f2333b7e22ec0b4cd333da733e00749)), closes [#169](https://github.com/yuzheng14/covro/issues/169)
* **ui:** show and copy conversation thread IDs ([#192](https://github.com/yuzheng14/covro/issues/192)) ([47086be](https://github.com/yuzheng14/covro/commit/47086bea739ae45d38a7eea1439cd08280cde5f4))
* **ui:** support JSON file previews ([#176](https://github.com/yuzheng14/covro/issues/176)) ([5b53c24](https://github.com/yuzheng14/covro/commit/5b53c24220be418ab43b5eca9ebba1b54f89483d))


### Bug Fixes

* **cli:** preserve macOS GUI sessions for background instances ([#198](https://github.com/yuzheng14/covro/issues/198)) ([86703b6](https://github.com/yuzheng14/covro/commit/86703b6e77283fa3c132d9d5300226473e0972c9))
* **ui:** display service size limits in MiB ([#195](https://github.com/yuzheng14/covro/issues/195)) ([de7aa85](https://github.com/yuzheng14/covro/commit/de7aa85d477436dc4d9686725c903004dc6d459b))
* **ui:** resize the composer from its top-right corner ([#194](https://github.com/yuzheng14/covro/issues/194)) ([db5a21f](https://github.com/yuzheng14/covro/commit/db5a21f67e1898d8a5537fa96c45d7879bab30e2))


### Performance Improvements

* **history:** page recent Codex conversation history ([#177](https://github.com/yuzheng14/covro/issues/177)) ([566669b](https://github.com/yuzheng14/covro/commit/566669b344018d24ee95a25c2921bcdedd13a43a))
* **ui:** cache conversation lists and reconcile server pages ([#196](https://github.com/yuzheng14/covro/issues/196)) ([d4fa3b4](https://github.com/yuzheng14/covro/commit/d4fa3b449d049e274bf96878b053d2a6e819c1ed))
* **ui:** cache conversation pages and reconcile server updates ([#180](https://github.com/yuzheng14/covro/issues/180)) ([eff1d63](https://github.com/yuzheng14/covro/commit/eff1d632ffda0f274df3a0115f7384d4677ab06c))
* **ui:** preload conversation history and preserve scroll position ([#178](https://github.com/yuzheng14/covro/issues/178)) ([c951e15](https://github.com/yuzheng14/covro/commit/c951e15f0097d0ea15a548b93ea57c0030e0a902))

## 0.1.0 (2026-10-19)


### Features

* send browser notifications when an agent finishes its work ([#128](https://github.com/yuzheng14/covro/issues/128)) ([75a70fd](https://github.com/yuzheng14/covro/commit/75a70fd18ce68d80dd99b25278bbf98cd0469695))
* **api:** provide cross-project session summaries and live status ([#29](https://github.com/yuzheng14/covro/issues/29)) ([f940fa5](https://github.com/yuzheng14/covro/commit/f940fa5e71d26e4513622c5ead04839435ea74e6)), closes [#24](https://github.com/yuzheng14/covro/issues/24)
* **brand:** introduce Covro with bilingual READMEs and SVG identity ([#155](https://github.com/yuzheng14/covro/issues/155)) ([c37fe33](https://github.com/yuzheng14/covro/commit/c37fe33162246a99b1af9934d766da5bd8a90851))
* **ci:** publish beta versions from tags and releases ([#170](https://github.com/yuzheng14/covro/issues/170)) ([d901d41](https://github.com/yuzheng14/covro/commit/d901d41b2fa3237ea7fa040680bfb422ee42d785))
* **cli:** distribute Covro through npm and support background startup ([#144](https://github.com/yuzheng14/covro/issues/144)) ([b84f98b](https://github.com/yuzheng14/covro/commit/b84f98b4feb38b0a6c453017c1e165c6e838f212))
* **codex:** add bounded JSONL RPC transport and simulator ([#3](https://github.com/yuzheng14/covro/issues/3)) ([4bc96a8](https://github.com/yuzheng14/covro/commit/4bc96a83a8362d50b429dda780c1b05a068da1f9))
* **codex:** manage app-server sessions turns and human requests ([#4](https://github.com/yuzheng14/covro/issues/4)) ([0386c3d](https://github.com/yuzheng14/covro/commit/0386c3d545dca8fe540106d280cbc28cf4c3046b))
* **config:** provide validated service configuration APIs with import and export ([#162](https://github.com/yuzheng14/covro/issues/162)) ([1b13d40](https://github.com/yuzheng14/covro/commit/1b13d400cb10c065762e6d1e0dff4cbc2451158a))
* **db:** persist deduplicated operations and execution markers ([#5](https://github.com/yuzheng14/covro/issues/5)) ([871e4ea](https://github.com/yuzheng14/covro/commit/871e4ea61f85bfe1b1c1ffa2f62dbba90c595396))
* fork conversations without taking over the source ([#20](https://github.com/yuzheng14/covro/issues/20)) ([4be13b7](https://github.com/yuzheng14/covro/commit/4be13b777189f3af822edcb4b22d888b60552f62))
* **projects:** persist project registrations and provide management APIs ([#42](https://github.com/yuzheng14/covro/issues/42)) ([8f2675c](https://github.com/yuzheng14/covro/commit/8f2675c9f2ca94486752aea1e97d810cfb62ec4e))
* **release:** automate multi-channel npm releases with release-please ([#147](https://github.com/yuzheng14/covro/issues/147)) ([b83590a](https://github.com/yuzheng14/covro/commit/b83590a4e8ee6c5dcf93c75722ea8c77b84d6bf7))
* require explicit consent for unverified Codex versions ([#16](https://github.com/yuzheng14/covro/issues/16)) ([6acb2d7](https://github.com/yuzheng14/covro/commit/6acb2d772dca645fb8e64768bb461b8f1a5a56ac))
* **server:** allow multiple configured public origins ([#18](https://github.com/yuzheng14/covro/issues/18)) ([ef1a4f0](https://github.com/yuzheng14/covro/commit/ef1a4f0645c2d19e6b96347a984051bb7688a7c2))
* **server:** coordinate task ownership approvals and reconciliation ([#8](https://github.com/yuzheng14/covro/issues/8)) ([bb5b598](https://github.com/yuzheng14/covro/commit/bb5b5988ede9e32873fbf1d15e68e2c46ebd1b42))
* **server:** project turn state and replay bounded snapshots ([#7](https://github.com/yuzheng14/covro/issues/7)) ([384a8bd](https://github.com/yuzheng14/covro/commit/384a8bdb3f9f0c5a5922261dac89027991c98566))
* **server:** serve authenticated HTTP and recoverable WebSockets ([#9](https://github.com/yuzheng14/covro/issues/9)) ([53f6c0d](https://github.com/yuzheng14/covro/commit/53f6c0d061c37c458a13fe1ba14427fae4df14d9))
* **server:** validate configuration and canonical project identity ([#6](https://github.com/yuzheng14/covro/issues/6)) ([d5f7569](https://github.com/yuzheng14/covro/commit/d5f756925e1c1f38da4e637d9fe0558fa83a3666))
* **ui:** add one-click Covro upgrades and draft recovery ([#146](https://github.com/yuzheng14/covro/issues/146)) ([6b8fb33](https://github.com/yuzheng14/covro/commit/6b8fb335361339b5400afe54d144d6df5f8528a7))
* **ui:** send messages with Enter and insert newlines with Shift+Enter ([#32](https://github.com/yuzheng14/covro/issues/32)) ([b354c07](https://github.com/yuzheng14/covro/commit/b354c07181599112c81d2a3073bab401019f22ff)), closes [#26](https://github.com/yuzheng14/covro/issues/26)
* **ui:** show Codex compatibility before upgrading Covro ([#158](https://github.com/yuzheng14/covro/issues/158)) ([c8575fe](https://github.com/yuzheng14/covro/commit/c8575fe95cdaa6c273a003929661aee2c42c889c))
* **ui:** add one-click copying for Markdown code blocks ([#119](https://github.com/yuzheng14/covro/issues/119)) ([ac305cd](https://github.com/yuzheng14/covro/commit/ac305cd19cbcd341ead37b4f30ea9bf86d111f18))
* **ui:** add colors and activation animations for Max and Ultra reasoning levels ([#108](https://github.com/yuzheng14/covro/issues/108)) ([ee1db60](https://github.com/yuzheng14/covro/commit/ee1db60a17cae3ac96a9252f8a41bb99fcd1d86a))
* **ui:** update archived and unarchived sessions immediately and reconcile acknowledgments ([#130](https://github.com/yuzheng14/covro/issues/130)) ([eb8f8ec](https://github.com/yuzheng14/covro/commit/eb8f8ec78502d0a466c0391ecdf3e8ca7d8c879d))
* **ui:** update renamed session titles immediately and preserve drafts on failure ([#131](https://github.com/yuzheng14/covro/issues/131)) ([37f7c6c](https://github.com/yuzheng14/covro/commit/37f7c6c9a1d8ce069955d501f8cefef34d9f1ddf))
* **ui:** edit service configuration visually and import or export JSON ([#163](https://github.com/yuzheng14/covro/issues/163)) ([439c46d](https://github.com/yuzheng14/covro/commit/439c46d54bbb3f5bbcba3f253213dea264555b67))
* **ui:** create sessions when the first prompt is sent ([#125](https://github.com/yuzheng14/covro/issues/125)) ([7b5b6c3](https://github.com/yuzheng14/covro/commit/7b5b6c3ee7f1fea6bf750549614fb77168d122a6))
* **ui:** add a copy button below assistant responses ([#135](https://github.com/yuzheng14/covro/issues/135)) ([b9fb4a9](https://github.com/yuzheng14/covro/commit/b9fb4a9a7c3bdf6a878a42191c3fbd8b3fd74bcd))
* **ui:** show average TPS for each completed turn ([#98](https://github.com/yuzheng14/covro/issues/98)) ([08f06b2](https://github.com/yuzheng14/covro/commit/08f06b2f3cb52421824095997a19cb2c2029274d))
* **ui:** add and manage server projects from the web interface ([#40](https://github.com/yuzheng14/covro/issues/40)) ([5def377](https://github.com/yuzheng14/covro/commit/5def377e6306a05a321e0d9bb3c72dd69196f7de))
* **ui:** show Fast mode status and support enabling or disabling it ([#111](https://github.com/yuzheng14/covro/issues/111)) ([3a78a18](https://github.com/yuzheng14/covro/commit/3a78a184c03858ecdd5358fec089c5c1ca0b6ea7))
* **ui:** show all projects in a flat list with cross-project task progress ([#30](https://github.com/yuzheng14/covro/issues/30)) ([b8f4b13](https://github.com/yuzheng14/covro/commit/b8f4b13ae239f766118eb1696923148d6872d2d3)), closes [#24](https://github.com/yuzheng14/covro/issues/24)
* **ui:** support editing session titles directly ([#97](https://github.com/yuzheng14/covro/issues/97)) ([125cdd0](https://github.com/yuzheng14/covro/commit/125cdd0f20f86a4b69052303a9b5c3f457b515c7)), closes [#28](https://github.com/yuzheng14/covro/issues/28)
* **ui:** show a distinct status and lifecycle for context compaction ([#101](https://github.com/yuzheng14/covro/issues/101)) ([8b05b9b](https://github.com/yuzheng14/covro/commit/8b05b9b9532820b78c2fe4b3e519900f9a82520f))
* **ui:** keep user prompts in a single sticky line and jump to the original message ([#102](https://github.com/yuzheng14/covro/issues/102)) ([7507645](https://github.com/yuzheng14/covro/commit/75076452a5a223d672335fa6f805c8f2ae3f4927))
* **ui:** unify permission mode menus and show the effective configuration ([#104](https://github.com/yuzheng14/covro/issues/104)) ([f7d5ff0](https://github.com/yuzheng14/covro/commit/f7d5ff031f52630bdeedd6415d1ba61a000f3b2f))
* **ui:** group and collapse consecutive tool calls and automatic reviews by default ([#82](https://github.com/yuzheng14/covro/issues/82)) ([fd77b48](https://github.com/yuzheng14/covro/commit/fd77b48decfc87df2d92fb41fe5cb41e80db19c6))
* **ui:** add floating collapse controls and restore reading positions for long tool calls ([#78](https://github.com/yuzheng14/covro/issues/78)) ([42c122e](https://github.com/yuzheng14/covro/commit/42c122e3ac053d85de06619d5b7fdd5144fa9927))
* **ui:** preview local images in responses with zoom controls ([#89](https://github.com/yuzheng14/covro/issues/89)) ([c5006e1](https://github.com/yuzheng14/covro/commit/c5006e1893307c8d6120e9c16c47988d6349cc21)), closes [#63](https://github.com/yuzheng14/covro/issues/63)
* **updates:** bind releases to verified Codex compatibility ([#157](https://github.com/yuzheng14/covro/issues/157)) ([bb9bc69](https://github.com/yuzheng14/covro/commit/bb9bc69da8afbd8ba820683650134bed5b57b869))
* **updates:** add npm release channels, upgrade restarts, and failure recovery ([#145](https://github.com/yuzheng14/covro/issues/145)) ([e39168b](https://github.com/yuzheng14/covro/commit/e39168bf234d62e81c438e416f6b386b5b0af7a5))
* **web:** add fork actions and recover uncertain fork results ([#21](https://github.com/yuzheng14/covro/issues/21)) ([114c4af](https://github.com/yuzheng14/covro/commit/114c4af7800756840709a140b3626b86c87858bd))
* **web:** add responsive workspace shell and runtime settings ([#11](https://github.com/yuzheng14/covro/issues/11)) ([c41dbd6](https://github.com/yuzheng14/covro/commit/c41dbd64c353e78a1dbd131e57537a8f63982c7f))
* **web:** connect the workspace to real gateway operations ([#13](https://github.com/yuzheng14/covro/issues/13)) ([f64907d](https://github.com/yuzheng14/covro/commit/f64907d4cb02851109038beeea43912a3931cd6a))
* **web:** recover per-thread streams and durable operation identities ([#10](https://github.com/yuzheng14/covro/issues/10)) ([d5b4b12](https://github.com/yuzheng14/covro/commit/d5b4b1278408a021e8273c2a3b63ed9a06d27fd1))
* **web:** render conversations diffs approvals and execution controls ([#12](https://github.com/yuzheng14/covro/issues/12)) ([92c87af](https://github.com/yuzheng14/covro/commit/92c87afaadc054c36ffe9161edd245bd50ec2862))
* preview Markdown file links in conversations with responsive reading layouts ([#143](https://github.com/yuzheng14/covro/issues/143)) ([d208000](https://github.com/yuzheng14/covro/commit/d208000e2cad6df6a10e1a7504084ceebe6c8e92))
* add interfaces for additional permission approvals and MCP interactions ([#39](https://github.com/yuzheng14/covro/issues/39)) ([d6a117e](https://github.com/yuzheng14/covro/commit/d6a117ee9a48cc0c71924893cfa68d957087630e))
* generate and save session titles using the Codex CLI policy ([#53](https://github.com/yuzheng14/covro/issues/53)) ([774a765](https://github.com/yuzheng14/covro/commit/774a7658db2cf3fde24be328fb92f910c355a416))
* integrate native Codex session archiving and restoration ([#66](https://github.com/yuzheng14/covro/issues/66)) ([4e5aae6](https://github.com/yuzheng14/covro/commit/4e5aae62674231b5de266cc162ae9cd21385730d))
* apply permission presets atomically and switch the native Codex approval reviewer ([#103](https://github.com/yuzheng14/covro/issues/103)) ([4467f66](https://github.com/yuzheng14/covro/commit/4467f6645821d5180c5027e1d04b64795ca22286))
* support /compact for session context compaction ([#76](https://github.com/yuzheng14/covro/issues/76)) ([7550934](https://github.com/yuzheng14/covro/commit/7550934d7480d8f058ee011d5e71a27fdfc2e283))
* support /export to download complete saved conversations ([#80](https://github.com/yuzheng14/covro/issues/80)) ([6775137](https://github.com/yuzheng14/covro/commit/67751378916a597e6b2dca7f6c749bab9ff45b8b))
* support /rename for persistent session renaming ([#79](https://github.com/yuzheng14/covro/issues/79)) ([715ad3c](https://github.com/yuzheng14/covro/commit/715ad3c5835ee58aac3ca7daba3464d21742b10c))
* support /review for reviewing uncommitted changes ([#77](https://github.com/yuzheng14/covro/issues/77)) ([a9cbedf](https://github.com/yuzheng14/covro/commit/a9cbedf5ecacf2d75c6d72da58b7b21b605e7c92))
* support pasting images and sending them with messages ([#52](https://github.com/yuzheng14/covro/issues/52)) ([8ad2c19](https://github.com/yuzheng14/covro/commit/8ad2c19fc0f6979513f9b0e1d7738badace5de14))
* read local images from project and temporary directories ([#87](https://github.com/yuzheng14/covro/issues/87)) ([da6c3b3](https://github.com/yuzheng14/covro/commit/da6c3b38cd057533e0d5668d6b9ae7c76f2823b0)), closes [#63](https://github.com/yuzheng14/covro/issues/63)
* support composer slash commands and session operations ([#65](https://github.com/yuzheng14/covro/issues/65)) ([8091144](https://github.com/yuzheng14/covro/commit/8091144ba6d95becc91e8357f57e9e73dcdf42c2))
* show the effective session configuration in a unified composer ([#51](https://github.com/yuzheng14/covro/issues/51)) ([aa382ed](https://github.com/yuzheng14/covro/commit/aa382ed46b868ffdc880a323fb3dc4686b833cb0))
* show the total duration and completion time of each turn ([#86](https://github.com/yuzheng14/covro/issues/86)) ([9817dae](https://github.com/yuzheng14/covro/commit/9817dae59339d440525647510ca049b35f4728b1))
* show automatic review results and rejection reasons ([#47](https://github.com/yuzheng14/covro/issues/47)) ([335f123](https://github.com/yuzheng14/covro/commit/335f1239d631dcb2f7eacb02ba1f0e188b3893a0))
* unify runtime setting selectors and composer tooltips ([#68](https://github.com/yuzheng14/covro/issues/68)) ([fc95a77](https://github.com/yuzheng14/covro/commit/fc95a77d5f7130a5cc9a603d095d09516ada725e))


### Bug Fixes

* **approvals:** support session-scoped authorization for MCP tools ([#121](https://github.com/yuzheng14/covro/issues/121)) ([dd98bb1](https://github.com/yuzheng14/covro/commit/dd98bb179268363b4ce49d19528ea156084274a9))
* **ci:** guarantee increasing dev release versions ([#167](https://github.com/yuzheng14/covro/issues/167)) ([1935798](https://github.com/yuzheng14/covro/commit/1935798484f5307140842b4e2732971b2648f2bd))
* **codex:** preserve startup failure details and retry initialization automatically ([#153](https://github.com/yuzheng14/covro/issues/153)) ([dc6ad19](https://github.com/yuzheng14/covro/commit/dc6ad194d7a0022ad19af39f5f64c84e517d8475))
* **codex:** filter session lists by project CWD to avoid global scans ([#156](https://github.com/yuzheng14/covro/issues/156)) ([bbc9599](https://github.com/yuzheng14/covro/commit/bbc95991db45593b6135db54d42208e560139639))
* **codex:** prevent stale events after interruption from affecting subsequent turns and execution markers ([#142](https://github.com/yuzheng14/covro/issues/142)) ([df14352](https://github.com/yuzheng14/covro/commit/df14352474c3f4027ffb25f447d17f96a1f11298))
* **npm:** publish and upgrade @covro/covro ([#166](https://github.com/yuzheng14/covro/issues/166)) ([1b30116](https://github.com/yuzheng14/covro/commit/1b30116d1360d3037af63f43a15e10c489d467b4))
* **release:** include complete history in the initial changelog ([#181](https://github.com/yuzheng14/covro/issues/181)) ([a669b39](https://github.com/yuzheng14/covro/commit/a669b39d118a90ddc9b89f9d20e4d5690972d26d))
* **ui:** make /new open a draft and defer session creation until the first message ([#132](https://github.com/yuzheng14/covro/issues/132)) ([c3f402e](https://github.com/yuzheng14/covro/commit/c3f402e6b4e49fbc62f3dcdb9cdb8f09283ad96f))
* **ui:** restore remote response images and unify zoom previews ([#126](https://github.com/yuzheng14/covro/issues/126)) ([43445e5](https://github.com/yuzheng14/covro/commit/43445e52dcbaaff2ac3a813b6fac26f3f3618af5))
* **ui:** compact the fixed controls at the top of the sidebar ([#124](https://github.com/yuzheng14/covro/issues/124)) ([37552e6](https://github.com/yuzheng14/covro/commit/37552e66b09e58185af4f64572099c953acba758))
* **ui:** remove excess left spacing from activity cards ([#138](https://github.com/yuzheng14/covro/issues/138)) ([606bb22](https://github.com/yuzheng14/covro/commit/606bb22ada87d2e14f4d77bf004afd60db587267))
* **ui:** place the Fork button next to the sidebar archive button ([#120](https://github.com/yuzheng14/covro/issues/120)) ([c05f179](https://github.com/yuzheng14/covro/commit/c05f1792240cfdedfce8410d5d282fee29ff757c)), closes [#100](https://github.com/yuzheng14/covro/issues/100)
* **ui:** display questions from asynchronous replies as blockquotes ([#137](https://github.com/yuzheng14/covro/issues/137)) ([734b68f](https://github.com/yuzheng14/covro/commit/734b68fab8dc0fe1fc1f4f01c2d0c2a333d7e241))
* **ui:** collapse tool calls by default and prevent status text from being squeezed ([#37](https://github.com/yuzheng14/covro/issues/37)) ([4865352](https://github.com/yuzheng14/covro/commit/48653528284ccef3d80072167a25a155e5f7d360))
* **ui:** leave the current session after archiving and keep the unarchived list visible ([#109](https://github.com/yuzheng14/covro/issues/109)) ([238485d](https://github.com/yuzheng14/covro/commit/238485db6503a2c95977fa51aadbe5d2cb43ab9a))
* **ui:** restore the single-line composer layout on mobile ([#127](https://github.com/yuzheng14/covro/issues/127)) ([bd1306c](https://github.com/yuzheng14/covro/commit/bd1306caeeaf0168bc79cf3bf1135fc670389711))
* **ui:** use approval and question confirmation labels that match the interaction type ([#88](https://github.com/yuzheng14/covro/issues/88)) ([65a67ef](https://github.com/yuzheng14/covro/commit/65a67ef21b33b5055775833445f58a6a23720913)), closes [#67](https://github.com/yuzheng14/covro/issues/67)
* **ui:** tighten turn completion notices and remove spacing left by old avatars ([#118](https://github.com/yuzheng14/covro/issues/118)) ([0d70a28](https://github.com/yuzheng14/covro/commit/0d70a28051c68c7d940b61006533e7b1531dadf5))
* **ui:** end session pagination correctly and skip empty pages automatically ([#117](https://github.com/yuzheng14/covro/issues/117)) ([8c2574c](https://github.com/yuzheng14/covro/commit/8c2574cf734fe40238454ccc5a7f590e7e5c6686))
* **ui:** distinguish user messages from assistant responses with themed bubbles ([#38](https://github.com/yuzheng14/covro/issues/38)) ([53e5540](https://github.com/yuzheng14/covro/commit/53e55406f0034504774dc38879cb0cef559d2633))
* **ui:** remove excess left spacing from turn change preview cards ([#154](https://github.com/yuzheng14/covro/issues/154)) ([030c2b2](https://github.com/yuzheng14/covro/commit/030c2b26871d7843352dbc908a82e7fbdf74d21d))
* **ui:** simplify sidebar project headings and make them sticky ([#136](https://github.com/yuzheng14/covro/issues/136)) ([f172fc0](https://github.com/yuzheng14/covro/commit/f172fc088ecae2cd174c35fff6158da31678f518))
* **ui:** compact the session list and correct source indicators and unread completion notices ([#91](https://github.com/yuzheng14/covro/issues/91)) ([096e9a2](https://github.com/yuzheng14/covro/commit/096e9a25142ec8924ffa52996cd941088cba094b))
* **ui:** use shadcn tooltips consistently and fix sidebar clipping ([#139](https://github.com/yuzheng14/covro/issues/139)) ([4d3fac6](https://github.com/yuzheng14/covro/commit/4d3fac6541cadcc96d790cb74d0c35e5ad16b4b8))
* **ui:** reduce the visual weight of partial failures in activity summary cards ([#107](https://github.com/yuzheng14/covro/issues/107)) ([5cf919a](https://github.com/yuzheng14/covro/commit/5cf919a11516c417e5b5bc3caa58f9cd9950cb6b))
* **ui:** limit model and project name widths while preserving narrow-screen layouts ([#123](https://github.com/yuzheng14/covro/issues/123)) ([61422fb](https://github.com/yuzheng14/covro/commit/61422fb56a636b8d1ef9e9ad6699fd50db12c83d))
* **ui:** hide assistant response names and avatars ([#85](https://github.com/yuzheng14/covro/issues/85)) ([2ed0767](https://github.com/yuzheng14/covro/commit/2ed076708a77cb6c3180897e2e6421fc6ef734e7))
* **ui:** size project names to their actual text width ([#134](https://github.com/yuzheng14/covro/issues/134)) ([b3d810c](https://github.com/yuzheng14/covro/commit/b3d810cedd5df358d902a75af2c8a8781a3e0ade))
* **web:** deduplicate React in production builds ([#19](https://github.com/yuzheng14/covro/issues/19)) ([4d460a5](https://github.com/yuzheng14/covro/commit/4d460a55b3eb3f1f98b2aacb800a17dd6120191f))
* sync session names from App Server instead of keeping the new-session title ([#45](https://github.com/yuzheng14/covro/issues/45)) ([56696e5](https://github.com/yuzheng14/covro/commit/56696e58bf0c7dc53bd1a1c2ee53c8acdb1ed753))
* fix Markdown table rendering in Codex responses ([#75](https://github.com/yuzheng14/covro/issues/75)) ([aca2505](https://github.com/yuzheng14/covro/commit/aca250575aee0770b0c9df2cc8e0ef4d1c2dd638))
* fix session reconciliation and recovery from unknown execution states ([#36](https://github.com/yuzheng14/covro/issues/36)) ([8e83a83](https://github.com/yuzheng14/covro/commit/8e83a83a933e9f5976f4f560a6e5c7230bcbecba))
* prevent oversized history responses from keeping the Codex gateway unavailable ([#70](https://github.com/yuzheng14/covro/issues/70)) ([9f1aa44](https://github.com/yuzheng14/covro/commit/9f1aa44c3763dcdd22931634b4b87904d4f7e9bd))
* stop marking all historical sessions as pending reconciliation after restart ([#129](https://github.com/yuzheng14/covro/issues/129)) ([630f278](https://github.com/yuzheng14/covro/commit/630f2784715d0d5efc888b314b2fead7091864c8))
* surface reconciliation 404 errors and recover stale browser records ([#50](https://github.com/yuzheng14/covro/issues/50)) ([113af1e](https://github.com/yuzheng14/covro/commit/113af1e488fdea0e8be20dc17f4c03d04de7c727))
* restore session permission indicators and distinguish higher reasoning levels ([#59](https://github.com/yuzheng14/covro/issues/59)) ([5dc4bae](https://github.com/yuzheng14/covro/commit/5dc4baee1b174b2bcb6e70fc2b0687e60fab4053))
* allow concurrent sessions in the same directory and clear stale execution state ([#35](https://github.com/yuzheng14/covro/issues/35)) ([ab52bdf](https://github.com/yuzheng14/covro/commit/ab52bdffbd296c28a4a4c3e7663dc95bbf9122d1))
* show Codex reconnection progress and failure status ([#58](https://github.com/yuzheng14/covro/issues/58)) ([d8e63b2](https://github.com/yuzheng14/covro/commit/d8e63b2e27f4152875ce7fc7cebb6dad2636134b))
* share the start page for empty sessions and exclude them from history and reload recovery ([#106](https://github.com/yuzheng14/covro/issues/106)) ([78de3aa](https://github.com/yuzheng14/covro/commit/78de3aaae0e600551a06b4dcc1be3cc3d02455c6))
* resume saved sessions automatically and suggest forking only when a session is occupied ([#54](https://github.com/yuzheng14/covro/issues/54)) ([17ea673](https://github.com/yuzheng14/covro/commit/17ea6730f39df2388c86e4e519f14c57a191ee2d))
* complete asynchronous question forms and the native answer flow ([#113](https://github.com/yuzheng14/covro/issues/113)) ([83c08ad](https://github.com/yuzheng14/covro/commit/83c08adfa4f6b1d7f191f5ea7a8cc695528f5742))
* integrate session recovery notices into the composer layout ([#60](https://github.com/yuzheng14/covro/issues/60)) ([cbe7b91](https://github.com/yuzheng14/covro/commit/cbe7b91ecd4df9b2cbe76f9f18551c3b1dec97f3))
* remember model and reasoning level preferences for new sessions ([#110](https://github.com/yuzheng14/covro/issues/110)) ([a98dcd2](https://github.com/yuzheng14/covro/commit/a98dcd2a9088ed271194d5622668edf44ae83a47))

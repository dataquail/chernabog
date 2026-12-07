# Changelog

## [0.17.0](https://github.com/dataquail/chernabog/compare/sdk-v0.16.0...sdk-v0.17.0) (2026-12-07)


### ⚠ BREAKING CHANGES

* **sdk:** a flow document that uses any of these blocks no longer compiles: author.waitForCi, author.localGate, author.push, ci.waitPreparing, pr.awaitReady, conflict.localGate, conflict.push, conflict.waitForCi, hybrid.localGate, hybrid.push, hybrid.waitForCi, epic.park, merged.awaitCi and plan.awaitAnswer. Use the organisms' forms: ci.read or ci.await with a park, pr.readDraft and a park on awaiting-ready, epic.recordWaiting and a park, merged.readCi and a park, plan.readAnswer and a park, and gate.local with branch.push (or the change.check molecule).
* **recipes:** @chernabog/recipes ships no TypeScript flows. A repo whose config.yaml imports one (flows.<name>.from: "@chernabog/recipes/<name>") fails to load once it updates the package; copy the organism instead. pr.baseSettled raises StepFailed alone.
* **sdk:** pr.merge and the pr.landing molecule have a pending outcome a document must route. Neither has been released.
* **sdk:** the implement organism parks on CI, and no block parks a document's run ([#855](https://github.com/dataquail/chernabog/issues/855))
* **sdk:** every block an atom, and documents say what each error means ([#841](https://github.com/dataquail/chernabog/issues/841))
* **sdk:** atoms raise their errors, and organisms say what each means ([#839](https://github.com/dataquail/chernabog/issues/839))
* **sdk:** a flow document resumes at the phase it parked on; the compiler enforces the boundary ([#621](https://github.com/dataquail/chernabog/issues/621))
* **sdk:** every park site records a phase of its own ([#600](https://github.com/dataquail/chernabog/issues/600))
* **sdk:** a with-person record no longer keeps the data of the phase it left, and a hand-back no longer records that phase again. A flow that waited for its old phase to come back reads handed-back { from }.
* **sdk:** Events.baseCiCompleted is removed from @chernabog/sdk. A finished CI run routes as a ci-run item, which Events.ciRunCompleted (the epic) and Events.mergeCiCompleted (post-merge) declare. A repo's copied recipes move with chernabog recipes upgrade, which every repo already needs for the core 2.0.0 floor.
* **core:** PhaseTransition.from is a PhaseRead ({phase, version}), not a Phase; `progress anomalies --acknowledge` takes the records to acknowledge, `<item>@<version>`, repeated.
* **core:** Backfill.survey and Ledger.survey are effects, not functions of logins; a repo lists its personas under `personas:`.
* **sdk:** a flow parks with Phases.park, not awaitSignal; Plan.awaitAnswer takes the spec; Plan.propose no longer records proposed; epic.park requires epic and progress; a binary refuses an SDK from before this release.
* **sdk:** open pull requests from before phases were recorded need a record, which backfill writes. Released with backfill (the default), upgrade in this order: stop the daemon, upgrade, run `chernabog progress backfill --repo <repo> --write` on each repo, then start the daemon, so no tick reads a repo before its backfill. If a release with backfill comes first, run its backfill on each repo, let review runs in flight finish, then upgrade; its records carry no `reviewed`, so a pull request whose persona had only commented gets one first review instead of a re-review. A run in flight under a legacy key (pr-N-review-K, pr-N-changes-K) starts no second run on its pull request, since the sources skip a pull request a run owns and a CI plan reserves an item by its claim, but its next item has a record key. A review-asked record written before this release has no `reviewed`, so a review asked of it is a first review, whoever reviewed before.
* @chernabog/core is the binary's contract with every repo's flows, and each repo runs the @chernabog/sdk it pins ([#167](https://github.com/dataquail/chernabog/issues/167))
* after upgrading, an enrolled repo's implement and human-initiated flows (and any flow of its own that calls Implement.claim or Hybrid.claim) take a claim ref that only Claims.releasing lets go when the run ends. Update them with `chernabog recipes diff` / `recipes add`, or wrap the run in `Claims.releasing(Claims.issue(issue))`, then `chernabog trust` the repo. Until then, `chernabog cancel <run>` on the run a skip names deletes the claim ref it left.
* flows that let errors through no longer compile, and GitHub.merge fails with MergeRefused instead of returning MergeOutcome. Repos move their baked flows with `chernabog recipes diff`.
* remove the SDK's whole workflows and review-loop triggers; the recipes write them out ([#67](https://github.com/dataquail/chernabog/issues/67)) (#69)
* opt-in flow recipes, baked into the repo as code, chosen at init and later ([#67](https://github.com/dataquail/chernabog/issues/67)) (#68)
* the fix flow is gone, with Review.fixTrigger, Review.fixWorkflow, Review.FixItem and the fix prompt; address-review replaces them.
* the ship flow and the label-driven review loop are gone, with Review.labelVerdict, Review.reviewRound and Review.cleanUp; Review.trigger and Review.workflow now work from review requests. limits.reviewRounds defaults to 1.

### Features

* @chernabog/core is the binary's contract with every repo's flows, and each repo runs the @chernabog/sdk it pins ([#167](https://github.com/dataquail/chernabog/issues/167)) ([4c9db37](https://github.com/dataquail/chernabog/commit/4c9db376061ce357cd9ceddfd367aa94210bfa07))
* a flow with no trigger is manual, and runs only when a person names its work ([#74](https://github.com/dataquail/chernabog/issues/74)) ([#111](https://github.com/dataquail/chernabog/issues/111)) ([2e1c539](https://github.com/dataquail/chernabog/commit/2e1c5394eafe9473819a21c4174b9a13fa56ef96))
* a person's Yes, not the agent, opens the pull request on the hybrid path ([#128](https://github.com/dataquail/chernabog/issues/128)) ([5f6e7c9](https://github.com/dataquail/chernabog/commit/5f6e7c9fd8477f8e16ff2cf821ee156f1841700e))
* a plan recipe: an agent turns a spec issue into an epic of ordered sub-issues ([#140](https://github.com/dataquail/chernabog/issues/140)) ([28e264f](https://github.com/dataquail/chernabog/commit/28e264f2858673f57c5eac7a0b35a3a7c7f9a76d))
* a run names the subjects it touched, instead of the engine recording its pull request ([#210](https://github.com/dataquail/chernabog/issues/210)) ([799e427](https://github.com/dataquail/chernabog/commit/799e427c7aac4edec0e6b833b1ebdbc30bad232a))
* a trigger can report an item as held, with a reason, and status shows it ([#183](https://github.com/dataquail/chernabog/issues/183)) ([ac588bf](https://github.com/dataquail/chernabog/commit/ac588bf6790ce91e96f937249ca207b8c1dfd5b8))
* act as several GitHub personas from one daemon ([#56](https://github.com/dataquail/chernabog/issues/56)) ([e83ddfe](https://github.com/dataquail/chernabog/commit/e83ddfed61b7ca33a58b5e73eb0a51a5d1ae68c2))
* answer a review that requests changes in the author's session, with address-review ([#54](https://github.com/dataquail/chernabog/issues/54)) ([#65](https://github.com/dataquail/chernabog/issues/65)) ([770505c](https://github.com/dataquail/chernabog/commit/770505c1f22cfda81d20148162a4e10b198e5494))
* CI is read as checks and statuses, the SDK decides the verdict, and cancel leaves labels to markers ([#217](https://github.com/dataquail/chernabog/issues/217)) ([caf8574](https://github.com/dataquail/chernabog/commit/caf85743f1fac8432f205baddfb26fe308a7e02c))
* claims are leases: the daemon renews its runs' claims, an expired one can be taken over, and a run that lost its claim ends as lost ([#169](https://github.com/dataquail/chernabog/issues/169)) ([7d90433](https://github.com/dataquail/chernabog/commit/7d90433ba3db386135d7dbdefcb299ad030fa2bc))
* claims are refs of their own, apart from the work branch ([#139](https://github.com/dataquail/chernabog/issues/139)) ([3fe9282](https://github.com/dataquail/chernabog/commit/3fe928220e25992096408a697641b8bff4bde5cf))
* **cli:** chernabog progress backfill writes a record for every open item with none (ADR 21) ([#544](https://github.com/dataquail/chernabog/issues/544)) ([c7bebe6](https://github.com/dataquail/chernabog/commit/c7bebe684a5a388fcfe5d36c39642978d8a9aea2))
* **config:** a repo names its GitHub Apps, which flows act as and a pool names as app:reviewer ([#531](https://github.com/dataquail/chernabog/issues/531)) ([35b5275](https://github.com/dataquail/chernabog/commit/35b5275f6ac7a8f095235f4a614c8d1076eb52bc))
* **core:** a phase record says when it was written and carries data for the next run ([#529](https://github.com/dataquail/chernabog/issues/529)) ([0631dda](https://github.com/dataquail/chernabog/commit/0631ddaaa7527874433f079cbccd94fe93684889))
* **core:** one persona set, from the repo's committed config ([#551](https://github.com/dataquail/chernabog/issues/551)) ([428d916](https://github.com/dataquail/chernabog/commit/428d91654598db220c4997f35858f82ca73511ea))
* **core:** Progress.advance compares and sets on the version the writer read ([#554](https://github.com/dataquail/chernabog/issues/554)) ([9924472](https://github.com/dataquail/chernabog/commit/9924472c2e04a3db791f8682e0601e3ba9ebdfbc))
* **daemon:** a run that parks ends there, on a daemon as in a CI job ([#535](https://github.com/dataquail/chernabog/issues/535)) ([dec3378](https://github.com/dataquail/chernabog/commit/dec33787c599b7c0c2d710fbd6df5259657091ff))
* **dashboard:** draw a flow's plan on the flows page ([#435](https://github.com/dataquail/chernabog/issues/435)) ([2ee978c](https://github.com/dataquail/chernabog/commit/2ee978c96eb3cf30b6ab9af14d4a9b896a526d9b))
* Epic.tasks works out which of an epic's tasks are ready, the base each stacks on, and why the rest wait ([#187](https://github.com/dataquail/chernabog/issues/187)) ([36ff85f](https://github.com/dataquail/chernabog/commit/36ff85f187b1f566c534c8009808d4dc2a53a864))
* flows declare their own settings, and core's settings are only the engine's ([#214](https://github.com/dataquail/chernabog/issues/214)) ([0037fdd](https://github.com/dataquail/chernabog/commit/0037fddf168d4144a716e301979637d13b1537e7))
* give a flow's steps their own agents by role ([#38](https://github.com/dataquail/chernabog/issues/38)) ([3c1293e](https://github.com/dataquail/chernabog/commit/3c1293e94adbc5be78a365d2092deccbf955f11f))
* hold an approved merge while CI on the base branch is red, rather than handing the pull request to a person ([#292](https://github.com/dataquail/chernabog/issues/292)) ([0ec429b](https://github.com/dataquail/chernabog/commit/0ec429b4ababedae53b6ee0ba4a0546a0e0cfe8a))
* implement adopts an open pull request that already closes its issue, instead of implementing it again ([#191](https://github.com/dataquail/chernabog/issues/191)) ([425803c](https://github.com/dataquail/chernabog/commit/425803c5d190cef04eddc0bba7f5df8af680846a))
* Implement and Hybrid blocks take a base branch per item, not only repo.baseBranch ([#168](https://github.com/dataquail/chernabog/issues/168)) ([1f716ea](https://github.com/dataquail/chernabog/commit/1f716eabe15863f27173ca083a54fed355080c1e))
* keep each persona's flow choices in machine config, keyed by repo slug ([#50](https://github.com/dataquail/chernabog/issues/50)) ([#60](https://github.com/dataquail/chernabog/issues/60)) ([9f2c65e](https://github.com/dataquail/chernabog/commit/9f2c65ea27cbbbc42adeecb59db43173b8bf1114))
* key a flow by its own label, and let a run own its pull request ([#39](https://github.com/dataquail/chernabog/issues/39)) ([80ea827](https://github.com/dataquail/chernabog/commit/80ea8274c41efc8ff90e6bb539368031c64be9c1))
* let a person's session push changes to humanOnlyPaths on the hybrid path ([#72](https://github.com/dataquail/chernabog/issues/72)) ([#73](https://github.com/dataquail/chernabog/issues/73)) ([9b0d0a3](https://github.com/dataquail/chernabog/commit/9b0d0a391f3811b815278f622534d45a84724068))
* log a Claude account in with a token from an environment variable ([#21](https://github.com/dataquail/chernabog/issues/21)) ([b566281](https://github.com/dataquail/chernabog/commit/b56628102c9a8dee19aac3e67b3ffde68c9c9234))
* markers: a run registers what it put on an item, and the daemon takes it off however the run ends ([#164](https://github.com/dataquail/chernabog/issues/164)) ([fdca485](https://github.com/dataquail/chernabog/commit/fdca4854162d396cec044d9589fc6352c0207600))
* opt-in flow recipes, baked into the repo as code, chosen at init and later ([#67](https://github.com/dataquail/chernabog/issues/67)) ([#68](https://github.com/dataquail/chernabog/issues/68)) ([a1d6db3](https://github.com/dataquail/chernabog/commit/a1d6db3602d5cbfdf24527ce60ca26a963f27bcf))
* PullRequest.merge, which merges only when that is safe ([#41](https://github.com/dataquail/chernabog/issues/41)) ([55559d1](https://github.com/dataquail/chernabog/commit/55559d1ea8685ced3a8644eb2f09b6da5c6a3af2))
* **recipes:** address-review ends a CI job on its fix's pending CI and resumes from the record ([#516](https://github.com/dataquail/chernabog/issues/516)) ([0977189](https://github.com/dataquail/chernabog/commit/097718933d92706cb1f8b6b541c0750722a89dcd))
* **recipes:** an epic recipe that implements an epic's tasks as stacked pull requests ([#193](https://github.com/dataquail/chernabog/issues/193)) ([0fe6ebd](https://github.com/dataquail/chernabog/commit/0fe6ebd023a2ef5e0fa87b9a4209222ece449ca7))
* **recipes:** an epic with ship set lands its layers, bottom to top, once each is approved ([#220](https://github.com/dataquail/chernabog/issues/220)) ([e614164](https://github.com/dataquail/chernabog/commit/e614164a5bbbac95175d439e97dabdb0f1b93a9e))
* **recipes:** compile flow documents with `chernabog recipes compile` ([#368](https://github.com/dataquail/chernabog/issues/368)) ([ba59ac1](https://github.com/dataquail/chernabog/commit/ba59ac135dc48c612f3b8b500e2929f210054ff3))
* **recipes:** compile installs an alias per molecule major and holds each to its recorded contract ([#847](https://github.com/dataquail/chernabog/issues/847)) ([ed354fd](https://github.com/dataquail/chernabog/commit/ed354fde0ed321508c8934e133731c06b3519c80))
* **recipes:** flow documents run a team's own stage from .chernabog/stages/ ([#389](https://github.com/dataquail/chernabog/issues/389)) ([93d557c](https://github.com/dataquail/chernabog/commit/93d557ca8ee572b67e057be9e6f6d00ef4168f01))
* **recipes:** implement ends a CI job on pending CI and resumes from the issue's record ([#515](https://github.com/dataquail/chernabog/issues/515)) ([0f21f25](https://github.com/dataquail/chernabog/commit/0f21f254bb78b425640c8f5abad4b988a7ef4980))
* **recipes:** order rules for flow documents, and `chernabog recipes blocks` ([#369](https://github.com/dataquail/chernabog/issues/369)) ([81e3915](https://github.com/dataquail/chernabog/commit/81e39155d0c40031982fd8c13eb9757fa8bdf28b))
* **recipes:** recipes as packages: @chernabog/recipes on its own cadence, company recipe packages, and flows that import a recipe ([#130](https://github.com/dataquail/chernabog/issues/130)) ([1d076c5](https://github.com/dataquail/chernabog/commit/1d076c5087bc48f18d91604878369354a1e21711))
* **recipes:** recipes compile resolves molecules from the repo and its packages ([#844](https://github.com/dataquail/chernabog/issues/844)) ([d9b51a2](https://github.com/dataquail/chernabog/commit/d9b51a283259093c5fd397ad413a4bbfb3e905f1))
* **recipes:** the address-review organism parks on its fix's CI and asks the reviewer again ([#863](https://github.com/dataquail/chernabog/issues/863)) ([9824040](https://github.com/dataquail/chernabog/commit/9824040f6580a8971a21aef0e3c4102aad982729))
* **recipes:** the author lands what the reviewer App approved ([#794](https://github.com/dataquail/chernabog/issues/794)) ([#802](https://github.com/dataquail/chernabog/issues/802)) ([78dd12d](https://github.com/dataquail/chernabog/commit/78dd12dce4ba624d9cf7079372bd6fad960ac0cf))
* **recipes:** the epic organism parks on its waiting record between rounds ([#878](https://github.com/dataquail/chernabog/issues/878)) ([ef03f65](https://github.com/dataquail/chernabog/commit/ef03f65fcf5725ec967ab0df61e678ae7c74b241))
* **recipes:** the epic run carries a lower layer's change up its stack ([#197](https://github.com/dataquail/chernabog/issues/197)) ([d528b27](https://github.com/dataquail/chernabog/commit/d528b278b6bcc026851cf18f9eb9fd7a95590e8d))
* **recipes:** the human-initiated and land organisms, with ci.await held inside a run's bound ([#873](https://github.com/dataquail/chernabog/issues/873)) ([84ea0b2](https://github.com/dataquail/chernabog/commit/84ea0b29162b773821148ea5f58168fea54162ec))
* **recipes:** the implement organism parks on an adopted draft ([#876](https://github.com/dataquail/chernabog/issues/876)) ([4f08e74](https://github.com/dataquail/chernabog/commit/4f08e741ec36503b2e1209c62a1b28368a9f7ef8))
* **recipes:** the organisms are the recipes @chernabog/recipes ships ([#879](https://github.com/dataquail/chernabog/issues/879)) ([9f3c1ea](https://github.com/dataquail/chernabog/commit/9f3c1ea5310ae463df39368a52ec82e8f5177490))
* **recipes:** the plan organism parks on a person's answer to its plan ([#875](https://github.com/dataquail/chernabog/issues/875)) ([e5c5c5b](https://github.com/dataquail/chernabog/commit/e5c5c5b6cb70205d1cca92755c1b926844c577c5))
* **recipes:** the post-merge organism parks on push CI on its merge commit ([#874](https://github.com/dataquail/chernabog/issues/874)) ([69ec703](https://github.com/dataquail/chernabog/commit/69ec7038e561c728d9d0a61a219cd04a1e3b36ca))
* **recipes:** the resolve-conflicts organism checks its merge with change.check and parks on its CI ([#872](https://github.com/dataquail/chernabog/issues/872)) ([b1982d2](https://github.com/dataquail/chernabog/commit/b1982d29e33b2d4a083c246acac90254e81e5007))
* **recipes:** the review organism lands through pr.landing and parks a held merge ([#856](https://github.com/dataquail/chernabog/issues/856)) ([e5c9a40](https://github.com/dataquail/chernabog/commit/e5c9a40f80c5c4b40a291aa35141626af562a41f))
* rehearse a flow end to end on a scratch repo, with stand-ins for the agent ([#121](https://github.com/dataquail/chernabog/issues/121)) ([c909932](https://github.com/dataquail/chernabog/commit/c909932e0fa210cafe90871d0469a37eff6efc8a))
* remove the SDK's whole workflows and review-loop triggers; the recipes write them out ([#67](https://github.com/dataquail/chernabog/issues/67)) ([#69](https://github.com/dataquail/chernabog/issues/69)) ([0c0207a](https://github.com/dataquail/chernabog/commit/0c0207a9530e8745106e528516e8690e9b9a736a))
* review through GitHub review requests, with a reviewer pool, review and re-review ([#53](https://github.com/dataquail/chernabog/issues/53)) ([#64](https://github.com/dataquail/chernabog/issues/64)) ([4599fb4](https://github.com/dataquail/chernabog/commit/4599fb415b05ac44caeb995156564bd93fb0ed62))
* route work to machines by assignee or requested reviewer ([#19](https://github.com/dataquail/chernabog/issues/19)) ([4aa9cbe](https://github.com/dataquail/chernabog/commit/4aa9cbe0652a1907e03c79f5004db184802c3595)), closes [#18](https://github.com/dataquail/chernabog/issues/18)
* routing is the flow's decision, not the engine's ([#215](https://github.com/dataquail/chernabog/issues/215)) ([805af1a](https://github.com/dataquail/chernabog/commit/805af1afb5cccbd2aacfad998771aa3d032bf7cc)), closes [#204](https://github.com/dataquail/chernabog/issues/204)
* run a review without relabelling, and hand off without needs-review ([#37](https://github.com/dataquail/chernabog/issues/37)) ([1f4495e](https://github.com/dataquail/chernabog/commit/1f4495e5e9cb8f46d143ecb74c773b4cbe63634c))
* runs whose issue or pull request goes away end as superseded (flows' stillValid, checked by the daemon) ([#160](https://github.com/dataquail/chernabog/issues/160)) ([c0bbcfb](https://github.com/dataquail/chernabog/commit/c0bbcfbcd76c5f7c1a85c15bc95b0a8e755fd858))
* **runs:** record where in its plan each step of a run ran, its branches and its ends ([#432](https://github.com/dataquail/chernabog/issues/432)) ([15a60fa](https://github.com/dataquail/chernabog/commit/15a60fa642c1a23bf6826734265545466375a263))
* **runs:** steps' ends and outcomes, a flow's lanes, and run log lines tagged with their step ([#351](https://github.com/dataquail/chernabog/issues/351)) ([871584c](https://github.com/dataquail/chernabog/commit/871584c555c2674a5c7b5afe2c82795516a032ef))
* **runs:** the daemon runs no flow itself, and the foreground run, rehearse and ci run fold their own journal ([#696](https://github.com/dataquail/chernabog/issues/696)) ([8f35a08](https://github.com/dataquail/chernabog/commit/8f35a08546ca0ac495dd1f191cef66c72e0b7670))
* **sdk:** a CI job's wait for CI parks on a record instead of polling ([#514](https://github.com/dataquail/chernabog/issues/514)) ([c9b1003](https://github.com/dataquail/chernabog/commit/c9b10037ec4402f4650858bfbd9d773a867965f4))
* **sdk:** a claiming atom's contract says what it claims, and how a run takes the claim again ([#851](https://github.com/dataquail/chernabog/issues/851)) ([3b85696](https://github.com/dataquail/chernabog/commit/3b8569644b7b3d3494cf07548107248d108aca27))
* **sdk:** a finished CI run wakes only what waits on it ([#555](https://github.com/dataquail/chernabog/issues/555)) ([c38058b](https://github.com/dataquail/chernabog/commit/c38058b9685e8fae0606580a770ab3c72fc757c5))
* **sdk:** a flow document resumes at the phase it parked on; the compiler enforces the boundary ([#621](https://github.com/dataquail/chernabog/issues/621)) ([6b6f3b8](https://github.com/dataquail/chernabog/commit/6b6f3b87854b0372fa4572cf8801bd92f9bdac74))
* **sdk:** a park is always a record ([#550](https://github.com/dataquail/chernabog/issues/550)) ([5411cca](https://github.com/dataquail/chernabog/commit/5411cca5b4b0940b8bb315f416509a1a525476ac))
* **sdk:** a park's within reads a team's duration setting, and a held merge says how long it held ([#867](https://github.com/dataquail/chernabog/issues/867)) ([1f3a47b](https://github.com/dataquail/chernabog/commit/1f3a47b58d1b374bf3cf284f14fee379f7198215))
* **sdk:** a pull request that changes a feature file is handed to a person ([#596](https://github.com/dataquail/chernabog/issues/596)) ([821dbd1](https://github.com/dataquail/chernabog/commit/821dbd12767745d2326209c09575f8993e9f47c4))
* **sdk:** a repeat exits with a named value, routed by its on:, and is bounded by a round limit ([#850](https://github.com/dataquail/chernabog/issues/850)) ([5387d1a](https://github.com/dataquail/chernabog/commit/5387d1aeeb09b9c28856b7b389c3825b45226832))
* **sdk:** add pr.readyForPerson, which gives a pull request to a person as a success ([#416](https://github.com/dataquail/chernabog/issues/416)) ([567ab40](https://github.com/dataquail/chernabog/commit/567ab40002f4e08469f55c3e183efab43ec9461e))
* **sdk:** an adopted pull request's wait for CI parks on the issue's record, and every CI park counts ciTimeout from `since` (audit W5) ([#542](https://github.com/dataquail/chernabog/issues/542)) ([841ae94](https://github.com/dataquail/chernabog/commit/841ae946f50f4205d3b7d71021686e452da5b936))
* **sdk:** an App persona's own events don't wake it, and a pull request's label does ([#791](https://github.com/dataquail/chernabog/issues/791)) ([#798](https://github.com/dataquail/chernabog/issues/798)) ([e8f466b](https://github.com/dataquail/chernabog/commit/e8f466ba2424826111617c0062019df10fad746b))
* **sdk:** an approval survives a head that only merged in its base ([#184](https://github.com/dataquail/chernabog/issues/184)) ([8a6c44f](https://github.com/dataquail/chernabog/commit/8a6c44f66cb9c082499c5325396117004fe3721e))
* **sdk:** an epic task's pending CI leaves its lane and the epic parks with it (audit W7, task CI) ([#543](https://github.com/dataquail/chernabog/issues/543)) ([db7a663](https://github.com/dataquail/chernabog/commit/db7a663d1e1d8755455de824ac6bcf04a004cf19))
* **sdk:** an epic's stack refresh parks on its pending CI and resumes from the epic's record ([#546](https://github.com/dataquail/chernabog/issues/546)) ([31bf391](https://github.com/dataquail/chernabog/commit/31bf391ef7c564879cb9f09ecab35d5b9c84c42e))
* **sdk:** an optional input is growth, and address-review checks its fix with change.check ([#869](https://github.com/dataquail/chernabog/issues/869)) ([0068356](https://github.com/dataquail/chernabog/commit/0068356f01c4360d6dc6c088ca71e6cb67e65b0f))
* **sdk:** an organism parks, and a new run takes it up at its resume node ([#852](https://github.com/dataquail/chernabog/issues/852)) ([6e75f8d](https://github.com/dataquail/chernabog/commit/6e75f8dd8c142add04b3307009b0098819b0ddce))
* **sdk:** atoms raise their errors, and organisms say what each means ([#839](https://github.com/dataquail/chernabog/issues/839)) ([94a4c11](https://github.com/dataquail/chernabog/commit/94a4c11e834071059fe5d17b178412aa8681a3b7))
* **sdk:** compile a flow document's plan, and carry it on the flow ([#431](https://github.com/dataquail/chernabog/issues/431)) ([75c1b54](https://github.com/dataquail/chernabog/commit/75c1b54a8b9a6f1ea7ff3f3bc859fb2543cd99f3)), closes [#423](https://github.com/dataquail/chernabog/issues/423)
* **sdk:** compile flow documents to flows, for implement and review ([#366](https://github.com/dataquail/chernabog/issues/366)) ([d632909](https://github.com/dataquail/chernabog/commit/d632909dd33957ffe59f3bdc9be43da99fe3f07b))
* **sdk:** compile the epic as a flow document ([#367](https://github.com/dataquail/chernabog/issues/367)) ([93b90aa](https://github.com/dataquail/chernabog/commit/93b90aadcdfe2e144974d255588ccd833e66038d))
* **sdk:** declare the phases each source reads and block records, and check the gaps across flows ([#452](https://github.com/dataquail/chernabog/issues/452)) ([2acdc71](https://github.com/dataquail/chernabog/commit/2acdc717f96c0a96b2de1db71d083dbda77534bb))
* **sdk:** deprecate the wake-only sources Plan.answers and PullRequest.baseTurnedGreen ([#707](https://github.com/dataquail/chernabog/issues/707)) ([e85ab24](https://github.com/dataquail/chernabog/commit/e85ab24a7a3a6d964f240e4cd1ffc719524ca770)), closes [#694](https://github.com/dataquail/chernabog/issues/694)
* **sdk:** every block an atom, and documents say what each error means ([#841](https://github.com/dataquail/chernabog/issues/841)) ([3e51b07](https://github.com/dataquail/chernabog/commit/3e51b07c72bd043668f62fd93380ee8e103fb408))
* **sdk:** every park site records a phase of its own ([#600](https://github.com/dataquail/chernabog/issues/600)) ([c706dc3](https://github.com/dataquail/chernabog/commit/c706dc3c98c681ee9635469a9720324198ee3c19))
* **sdk:** flows declare the GitHub events that wake them, and a workflow's on: block is built from them ([#466](https://github.com/dataquail/chernabog/issues/466)) ([04948af](https://github.com/dataquail/chernabog/commit/04948af6f4cfb91edf78ac10166612c42de730c0))
* **sdk:** handing an item to a person records a with-person phase; the needs-human label is its projection ([#595](https://github.com/dataquail/chernabog/issues/595)) ([1206b32](https://github.com/dataquail/chernabog/commit/1206b32c5cd005666546251cc43015139bfa18b0))
* **sdk:** implement holds a blocked issue, and leaves an epic run's tasks to it ([#188](https://github.com/dataquail/chernabog/issues/188)) ([4f66c12](https://github.com/dataquail/chernabog/commit/4f66c121764859caa0b31a893f09d05bdd0379b2)), closes [#177](https://github.com/dataquail/chernabog/issues/177)
* **sdk:** let pr.open open a draft pull request ([#415](https://github.com/dataquail/chernabog/issues/415)) ([ce77ebc](https://github.com/dataquail/chernabog/commit/ce77ebc044db0a82bad5191653b3db7d258f4bc1))
* **sdk:** molecules named by package and major, with contract and body hashes in the plan ([#846](https://github.com/dataquail/chernabog/issues/846)) ([4026776](https://github.com/dataquail/chernabog/commit/4026776bf655f5c5875e62869b334b3fcd5f9f0f))
* **sdk:** molecules, the layer between atoms and organisms ([#838](https://github.com/dataquail/chernabog/issues/838)) ([e1e040e](https://github.com/dataquail/chernabog/commit/e1e040eba8f36a1cd4dce4e6d1a3259057138bb4))
* **sdk:** one contract for atoms and molecules, passed in with no module state ([#842](https://github.com/dataquail/chernabog/issues/842)) ([b6b6c38](https://github.com/dataquail/chernabog/commit/b6b6c38b66c4ea8f6da60b070b62dc72d808ffc8))
* **sdk:** one projector writes the status labels from the ledger; no flow writes one directly ([#632](https://github.com/dataquail/chernabog/issues/632)) ([c05d742](https://github.com/dataquail/chernabog/commit/c05d742acbd231de3d4e54e2e0f6adb6b9b12af9))
* **sdk:** one transition catalogue for the compiler and the ledger ([#552](https://github.com/dataquail/chernabog/issues/552)) ([4c5a464](https://github.com/dataquail/chernabog/commit/4c5a464aad6ff4b1d921c2d0b62777b7c51589ba))
* **sdk:** pr.merge says pending, and the review organisms park until CI settles ([#865](https://github.com/dataquail/chernabog/issues/865)) ([9eb85bc](https://github.com/dataquail/chernabog/commit/9eb85bc0ecc40d85e964dfb7c716fce5573a822d))
* **sdk:** read a molecule's remaining outcome without nesting under it ([#848](https://github.com/dataquail/chernabog/issues/848)) ([f7a0e50](https://github.com/dataquail/chernabog/commit/f7a0e50a16858898cc33f387ea04f74ef8eb051a))
* **sdk:** record atoms' contracts and refuse a change within a major ([#834](https://github.com/dataquail/chernabog/issues/834)) ([5489de7](https://github.com/dataquail/chernabog/commit/5489de7a3eb75d7193c8c249261f46192497f1c0))
* **sdk:** remove the blocks that waited within a run ([#880](https://github.com/dataquail/chernabog/issues/880)) ([fc00ecb](https://github.com/dataquail/chernabog/commit/fc00ecbba3ea63948e5b9a9a00f5cd35530e0981))
* **sdk:** resolve-conflicts' wait for CI on its merge parks over the review phase and puts it back (audit W6) ([#541](https://github.com/dataquail/chernabog/issues/541)) ([e891a3f](https://github.com/dataquail/chernabog/commit/e891a3f3f42d76ff97637fd796c4717e370f2999))
* **sdk:** run the review loop on recorded phases ([#454](https://github.com/dataquail/chernabog/issues/454)) ([561f1d5](https://github.com/dataquail/chernabog/commit/561f1d5324fc50519473a84398c80cf9b90d677d))
* **sdk:** say which subjects each block suits, in recipes blocks and in check ([#417](https://github.com/dataquail/chernabog/issues/417)) ([75e7290](https://github.com/dataquail/chernabog/commit/75e729043b9e6a55524f696e1a3ab80dd4200e0a))
* **sdk:** sources hold an item whose record has an unknown writer or an undeclared transition (ADR 21, decision 5) ([#548](https://github.com/dataquail/chernabog/issues/548)) ([78d8d0b](https://github.com/dataquail/chernabog/commit/78d8d0ba8115f95462204feb8e74f75eb0610681))
* **sdk:** Stack.refreshLayer brings a layer whose base moved up to date and adjusts it, outside the review rounds ([#189](https://github.com/dataquail/chernabog/issues/189)) ([205ab4c](https://github.com/dataquail/chernabog/commit/205ab4c2f4314585baf3ae81e751385b3e400d2f))
* **sdk:** Stack.syncBase merges a layer's moved base in, including a squash-merged layer below ([#186](https://github.com/dataquail/chernabog/issues/186)) ([1487c3f](https://github.com/dataquail/chernabog/commit/1487c3f69a5fae456f84f1bd5f0b72df2ab3d5bb))
* **sdk:** suggest the nearest block, source, outcome or stage a document misnames ([#413](https://github.com/dataquail/chernabog/issues/413)) ([4c554d0](https://github.com/dataquail/chernabog/commit/4c554d0b210a4c986a142ee1b15ae488cfc8baa7))
* **sdk:** the implement organism parks on CI, and no block parks a document's run ([#855](https://github.com/dataquail/chernabog/issues/855)) ([3ba5a44](https://github.com/dataquail/chernabog/commit/3ba5a44eadbb5cc55752d5eaf54670bbdcd61f1c))
* **sdk:** the review sources read the record alone (audit S6, S7) ([#545](https://github.com/dataquail/chernabog/issues/545)) ([937d4d8](https://github.com/dataquail/chernabog/commit/937d4d884fc5c5b376b44494f9ef5f49102a02e1))
* **sdk:** the reviewer App re-reviews a new head, and its label asks for a review from scratch ([#801](https://github.com/dataquail/chernabog/issues/801)) ([00b355a](https://github.com/dataquail/chernabog/commit/00b355ac705b2813f664bc5ffb43426e48a45140))
* **sdk:** the reviewer App reviews by its check, found by CI and its label ([#792](https://github.com/dataquail/chernabog/issues/792)) ([#800](https://github.com/dataquail/chernabog/issues/800)) ([85a94ba](https://github.com/dataquail/chernabog/commit/85a94bae34ac9fc88c141865b16cc7ea68021d48))
* **sdk:** write the address-review recipe as a flow document ([#391](https://github.com/dataquail/chernabog/issues/391)) ([16a8030](https://github.com/dataquail/chernabog/commit/16a803049dad23a8c1e9dd7ab8928438a21c2fbd))
* **sdk:** write the human-initiated recipe as a flow document ([#394](https://github.com/dataquail/chernabog/issues/394)) ([432bda5](https://github.com/dataquail/chernabog/commit/432bda5c1878bd0fab35f4562a5e0b52ffa92e36))
* **sdk:** write the plan recipe as a flow document ([#395](https://github.com/dataquail/chernabog/issues/395)) ([bba394d](https://github.com/dataquail/chernabog/commit/bba394d59e345fd8fe3c0216544278a4131df0a4))
* **sdk:** write the post-merge recipe as a flow document ([#393](https://github.com/dataquail/chernabog/issues/393)) ([f938cc5](https://github.com/dataquail/chernabog/commit/f938cc5fe73e95adde696b5f37be3a950e2fd6ad))
* **sdk:** write the re-review recipe as a flow document ([#390](https://github.com/dataquail/chernabog/issues/390)) ([af50c71](https://github.com/dataquail/chernabog/commit/af50c71446f43fef393e46a86815996bb61da8dc))
* **sdk:** write the resolve-conflicts recipe as a flow document ([#392](https://github.com/dataquail/chernabog/issues/392)) ([a6e348d](https://github.com/dataquail/chernabog/commit/a6e348d9e514044368830ac0967e5ba698d2bdd9))
* start an issue with a person on the hybrid path, with a human-initiated flow a repo writes itself ([#66](https://github.com/dataquail/chernabog/issues/66)) ([0122fd8](https://github.com/dataquail/chernabog/commit/0122fd8ca4d514c804cb7cbdf36c9a3af840b9e4))
* steps to re-check a review and to consider its findings ([#40](https://github.com/dataquail/chernabog/issues/40)) ([5f45794](https://github.com/dataquail/chernabog/commit/5f457946c87029d53aa4f328513ab22ff1c99894))
* the config branch is GitHub's default, and a flow's work targets its own base ([#216](https://github.com/dataquail/chernabog/issues/216)) ([4a4ffd5](https://github.com/dataquail/chernabog/commit/4a4ffd5c0bb81aa58c232c339f07827d006258be))
* typed SDK errors; flows handle the work's errors, and setup errors stop a persona before its flows run ([#75](https://github.com/dataquail/chernabog/issues/75)) ([#78](https://github.com/dataquail/chernabog/issues/78)) ([d6cc447](https://github.com/dataquail/chernabog/commit/d6cc4472f1ce24624db8091ba21991964ac6c126))


### Bug Fixes

* a worktree left by an earlier run is reset to the claimed branch, so implement's push no longer fails with stale info ([#159](https://github.com/dataquail/chernabog/issues/159)) ([9552a27](https://github.com/dataquail/chernabog/commit/9552a27ae3562b6f82f56adc447e8b8e6279f24a))
* keep Orca sessions alive while they run, and hand failed runs to a person ([#28](https://github.com/dataquail/chernabog/issues/28)) ([bb1902d](https://github.com/dataquail/chernabog/commit/bb1902de03f467e4362e00639c47a801212eb010))
* one phase thread that isn't a record holds only its own item ([#572](https://github.com/dataquail/chernabog/issues/572)) ([11b07c8](https://github.com/dataquail/chernabog/commit/11b07c8ae3d223772e250a20c5075d523cd7b8c9))
* **recipes:** a re-review requests changes only for a blocking finding, and fixes keep the pull request's description current ([#337](https://github.com/dataquail/chernabog/issues/337)) ([c545d57](https://github.com/dataquail/chernabog/commit/c545d571df549c91806f00882e66086f2c5b8e36))
* **recipes:** a repo that checks its titles gets conventional commits, and CI fixes edit a failing title ([#247](https://github.com/dataquail/chernabog/issues/247)) ([6e7c51a](https://github.com/dataquail/chernabog/commit/6e7c51a9daf3aad93ea7dc3a66c8ddcf868ed7de))
* **recipes:** an approved layer of a stack waits for the layer below, rather than going to a person ([#219](https://github.com/dataquail/chernabog/issues/219)) ([4f450ab](https://github.com/dataquail/chernabog/commit/4f450ab73f79751a630e7c30ecd0594c0726519b))
* **recipes:** an epic reads its layers again when the review flow merged one it was landing ([#784](https://github.com/dataquail/chernabog/issues/784)) ([178a465](https://github.com/dataquail/chernabog/commit/178a4656b7f6841337bff12d2f9a1a1a0e849cda))
* **recipes:** an epic task whose layer below merges mid-task opens on the branch that layer merged into ([#265](https://github.com/dataquail/chernabog/issues/265)) ([114033d](https://github.com/dataquail/chernabog/commit/114033db536953a9c8a399bc13e0ef31c2aa684b))
* **recipes:** resolve-conflicts records a squash-merged layer below before merging its base ([#347](https://github.com/dataquail/chernabog/issues/347)) ([94b5d7d](https://github.com/dataquail/chernabog/commit/94b5d7d2793797442d2fa46f792d71e449600101))
* review, address-review and merge treat a pull request stacked on another branch as a layer ([#185](https://github.com/dataquail/chernabog/issues/185)) ([9b834b8](https://github.com/dataquail/chernabog/commit/9b834b8e06b5c52a76de925183a106fbea643c82))
* **sdk:** a flow document parked on CI is taken up again at the node it parked on, from its record ([#537](https://github.com/dataquail/chernabog/issues/537)) ([c769c53](https://github.com/dataquail/chernabog/commit/c769c53a5d990051119fadb2160f089a12b6eb00))
* **sdk:** a flow document's plan answer and merge hold are taken up again at their node, from their record ([#538](https://github.com/dataquail/chernabog/issues/538)) ([6e52683](https://github.com/dataquail/chernabog/commit/6e52683b9670437015a4c0829a59ddca413ba29b))
* **sdk:** a hand-back records handed-back, never the phase the item left ([#602](https://github.com/dataquail/chernabog/issues/602)) ([7e4b9e6](https://github.com/dataquail/chernabog/commit/7e4b9e6a5edf2828521033a8e4a35fd3b341b9d1)), closes [#557](https://github.com/dataquail/chernabog/issues/557)
* **sdk:** a merge held in a CI job is taken up again once the base is green, or its hold runs out ([#533](https://github.com/dataquail/chernabog/issues/533)) ([d2a239d](https://github.com/dataquail/chernabog/commit/d2a239dec1c352ce862e338ef62298ab1e576ced))
* **sdk:** a park names its persona, and the review organisms' parks are never stranded ([#866](https://github.com/dataquail/chernabog/issues/866)) ([e0398df](https://github.com/dataquail/chernabog/commit/e0398dfe750d5adf5703270c59612cc840fb8d90))
* **sdk:** a plan parked in a CI job is taken up again once a person answers it, or nobody does in time ([#532](https://github.com/dataquail/chernabog/issues/532)) ([5184586](https://github.com/dataquail/chernabog/commit/51845865e3b6fcc064b4380be501a5d6bc6e0c5c))
* **sdk:** addressing a review stops for a person when the author leaves edits uncommitted ([#194](https://github.com/dataquail/chernabog/issues/194)) ([657528d](https://github.com/dataquail/chernabog/commit/657528dfc6288a348a27585cab9f11f964e6d2a6)), closes [#192](https://github.com/dataquail/chernabog/issues/192)
* **sdk:** an adopted draft parked in a CI job is taken up again once it is ready or its time is up ([#530](https://github.com/dataquail/chernabog/issues/530)) ([c345905](https://github.com/dataquail/chernabog/commit/c345905d7b2e8d81d91126b5313a5f3b3f7cdd40))
* **sdk:** an epic parked between rounds is taken up again only once a layer changes, from its record ([#536](https://github.com/dataquail/chernabog/issues/536)) ([0175a97](https://github.com/dataquail/chernabog/commit/0175a9796523665c5b29ade58c5c99a288664e8f))
* **sdk:** claim a task on what its layer below merged into, once that one has ([#440](https://github.com/dataquail/chernabog/issues/440)) ([9bbaf27](https://github.com/dataquail/chernabog/commit/9bbaf278b0731dba96962a1538ad099cc6df3bc2))
* **sdk:** end a CI wait once the pull request conflicts with its base ([#674](https://github.com/dataquail/chernabog/issues/674)) ([2b947f8](https://github.com/dataquail/chernabog/commit/2b947f8b90b6f6532184b49cc63d58976d407c9f))
* **sdk:** Implement.readied finds waiting runs by their awaiting-ready record, not the label ([#525](https://github.com/dataquail/chernabog/issues/525)) ([f9a1e4c](https://github.com/dataquail/chernabog/commit/f9a1e4c2fbdcd504036e48c2d9f9bb9cd297e955))
* **sdk:** in-run waits stay inside a spoke's bound, and a document reads its parks back ([#862](https://github.com/dataquail/chernabog/issues/862)) ([7022a48](https://github.com/dataquail/chernabog/commit/7022a482a49c37e380e45eceefbaa7a02f8577b9))
* **sdk:** issue, plan and epic sources read with-person from the record, not the needs-human label ([#606](https://github.com/dataquail/chernabog/issues/606)) ([0428070](https://github.com/dataquail/chernabog/commit/042807057009f2038ee88b19881547d94d564fe1))
* **sdk:** merge an approved auto:ship pull request once its pending checks pass ([#785](https://github.com/dataquail/chernabog/issues/785)) ([d383aca](https://github.com/dataquail/chernabog/commit/d383acae83d8cccf607a5947579f5342f5c57ea4)), closes [#759](https://github.com/dataquail/chernabog/issues/759)
* **sdk:** order check carries open work across rounds, and walks each state once ([#388](https://github.com/dataquail/chernabog/issues/388)) ([58c5e17](https://github.com/dataquail/chernabog/commit/58c5e17f89fa2e0a04828e3d98670e6b78ab2400))
* **sdk:** post-merge knows a merge was watched by its watched record, not the comment marker ([#539](https://github.com/dataquail/chernabog/issues/539)) ([7c415c5](https://github.com/dataquail/chernabog/commit/7c415c5b1dc574c718399173bb97a343c646c09b))
* **sdk:** post-merge parks on a merge commit's pending push CI and resumes from its record ([#540](https://github.com/dataquail/chernabog/issues/540)) ([d61318e](https://github.com/dataquail/chernabog/commit/d61318ec9cbb616934dbdcab7d5b42f2197c8c43))
* **sdk:** pull request sources read with-person from the record, not the needs-human label ([#607](https://github.com/dataquail/chernabog/issues/607)) ([b9fe002](https://github.com/dataquail/chernabog/commit/b9fe002996f76e22991a463a5050e4f8971c16c2))
* **sdk:** record a review's phase before posting it ([#704](https://github.com/dataquail/chernabog/issues/704)) ([00432e9](https://github.com/dataquail/chernabog/commit/00432e97879d2616d0cb03c92f6c090aca1234a5))
* **sdk:** refuse a block or source name defined twice in the catalogue ([#387](https://github.com/dataquail/chernabog/issues/387)) ([bb490a5](https://github.com/dataquail/chernabog/commit/bb490a5b731768b958968291f9340adcfc9159fb)), closes [#374](https://github.com/dataquail/chernabog/issues/374)
* **sdk:** say what fresh agents couldn't act on when writing a flow document ([#396](https://github.com/dataquail/chernabog/issues/396)) ([02c71a6](https://github.com/dataquail/chernabog/commit/02c71a68aaf16a40e2c9c1d479d0d6955d5841bc))
* **sdk:** take a parked plan up the same way in the recipe and the document ([#740](https://github.com/dataquail/chernabog/issues/740)) ([f959350](https://github.com/dataquail/chernabog/commit/f959350122c2b28dc85f213cd8180bdc21adf3c2)), closes [#710](https://github.com/dataquail/chernabog/issues/710)
* **sdk:** the author's session and a claim's facts come from the record, not comment markers ([#628](https://github.com/dataquail/chernabog/issues/628)) ([27fea09](https://github.com/dataquail/chernabog/commit/27fea0910d596c85af62bb1b73a59dd25145d618))
* **sdk:** the merge gate and the review flows read the reviewed sha from the record ([#599](https://github.com/dataquail/chernabog/issues/599)) ([b4bec3e](https://github.com/dataquail/chernabog/commit/b4bec3e8fdc5b0d5b42847e10979d7103e1c8399))
* **sdk:** the posted plan lives in the ledger; its comment is only for people ([#608](https://github.com/dataquail/chernabog/issues/608)) ([0784228](https://github.com/dataquail/chernabog/commit/078422842ef2fd6a264ebc1558495b858fb98769))
* **sdk:** the world is input, never record: a sabotage suite, a lint rule, and hand-backs a projection can't lose ([#633](https://github.com/dataquail/chernabog/issues/633)) ([8f6508a](https://github.com/dataquail/chernabog/commit/8f6508a919e310a4c2ecff0cde35f1d90d250943))
* the pre-commit hook runs the fast checks, not the tests, so an agent's commit lands before it answers ([#199](https://github.com/dataquail/chernabog/issues/199)) ([e4b56a8](https://github.com/dataquail/chernabog/commit/e4b56a89d13f29e4e9765a632a4ecd52979c8d3f)), closes [#198](https://github.com/dataquail/chernabog/issues/198)

## [0.16.0](https://github.com/dataquail/chernabog/compare/sdk-v0.15.0...sdk-v0.16.0) (2026-12-07)


### ⚠ BREAKING CHANGES

* **sdk:** a flow document that uses any of these blocks no longer compiles: author.waitForCi, author.localGate, author.push, ci.waitPreparing, pr.awaitReady, conflict.localGate, conflict.push, conflict.waitForCi, hybrid.localGate, hybrid.push, hybrid.waitForCi, epic.park, merged.awaitCi and plan.awaitAnswer. Use the organisms' forms: ci.read or ci.await with a park, pr.readDraft and a park on awaiting-ready, epic.recordWaiting and a park, merged.readCi and a park, plan.readAnswer and a park, and gate.local with branch.push (or the change.check molecule).
* **recipes:** @chernabog/recipes ships no TypeScript flows. A repo whose config.yaml imports one (flows.<name>.from: "@chernabog/recipes/<name>") fails to load once it updates the package; copy the organism instead. pr.baseSettled raises StepFailed alone.
* **sdk:** pr.merge and the pr.landing molecule have a pending outcome a document must route. Neither has been released.
* **sdk:** the implement organism parks on CI, and no block parks a document's run ([#855](https://github.com/dataquail/chernabog/issues/855))
* **sdk:** every block an atom, and documents say what each error means ([#841](https://github.com/dataquail/chernabog/issues/841))
* **sdk:** atoms raise their errors, and organisms say what each means ([#839](https://github.com/dataquail/chernabog/issues/839))

### Features

* **recipes:** compile installs an alias per molecule major and holds each to its recorded contract ([#847](https://github.com/dataquail/chernabog/issues/847)) ([ed354fd](https://github.com/dataquail/chernabog/commit/ed354fde0ed321508c8934e133731c06b3519c80))
* **recipes:** recipes compile resolves molecules from the repo and its packages ([#844](https://github.com/dataquail/chernabog/issues/844)) ([d9b51a2](https://github.com/dataquail/chernabog/commit/d9b51a283259093c5fd397ad413a4bbfb3e905f1))
* **recipes:** the address-review organism parks on its fix's CI and asks the reviewer again ([#863](https://github.com/dataquail/chernabog/issues/863)) ([9824040](https://github.com/dataquail/chernabog/commit/9824040f6580a8971a21aef0e3c4102aad982729))
* **recipes:** the epic organism parks on its waiting record between rounds ([#878](https://github.com/dataquail/chernabog/issues/878)) ([ef03f65](https://github.com/dataquail/chernabog/commit/ef03f65fcf5725ec967ab0df61e678ae7c74b241))
* **recipes:** the human-initiated and land organisms, with ci.await held inside a run's bound ([#873](https://github.com/dataquail/chernabog/issues/873)) ([84ea0b2](https://github.com/dataquail/chernabog/commit/84ea0b29162b773821148ea5f58168fea54162ec))
* **recipes:** the implement organism parks on an adopted draft ([#876](https://github.com/dataquail/chernabog/issues/876)) ([4f08e74](https://github.com/dataquail/chernabog/commit/4f08e741ec36503b2e1209c62a1b28368a9f7ef8))
* **recipes:** the organisms are the recipes @chernabog/recipes ships ([#879](https://github.com/dataquail/chernabog/issues/879)) ([9f3c1ea](https://github.com/dataquail/chernabog/commit/9f3c1ea5310ae463df39368a52ec82e8f5177490))
* **recipes:** the plan organism parks on a person's answer to its plan ([#875](https://github.com/dataquail/chernabog/issues/875)) ([e5c5c5b](https://github.com/dataquail/chernabog/commit/e5c5c5b6cb70205d1cca92755c1b926844c577c5))
* **recipes:** the post-merge organism parks on push CI on its merge commit ([#874](https://github.com/dataquail/chernabog/issues/874)) ([69ec703](https://github.com/dataquail/chernabog/commit/69ec7038e561c728d9d0a61a219cd04a1e3b36ca))
* **recipes:** the resolve-conflicts organism checks its merge with change.check and parks on its CI ([#872](https://github.com/dataquail/chernabog/issues/872)) ([b1982d2](https://github.com/dataquail/chernabog/commit/b1982d29e33b2d4a083c246acac90254e81e5007))
* **recipes:** the review organism lands through pr.landing and parks a held merge ([#856](https://github.com/dataquail/chernabog/issues/856)) ([e5c9a40](https://github.com/dataquail/chernabog/commit/e5c9a40f80c5c4b40a291aa35141626af562a41f))
* **sdk:** a claiming atom's contract says what it claims, and how a run takes the claim again ([#851](https://github.com/dataquail/chernabog/issues/851)) ([3b85696](https://github.com/dataquail/chernabog/commit/3b8569644b7b3d3494cf07548107248d108aca27))
* **sdk:** a park's within reads a team's duration setting, and a held merge says how long it held ([#867](https://github.com/dataquail/chernabog/issues/867)) ([1f3a47b](https://github.com/dataquail/chernabog/commit/1f3a47b58d1b374bf3cf284f14fee379f7198215))
* **sdk:** a repeat exits with a named value, routed by its on:, and is bounded by a round limit ([#850](https://github.com/dataquail/chernabog/issues/850)) ([5387d1a](https://github.com/dataquail/chernabog/commit/5387d1aeeb09b9c28856b7b389c3825b45226832))
* **sdk:** an optional input is growth, and address-review checks its fix with change.check ([#869](https://github.com/dataquail/chernabog/issues/869)) ([0068356](https://github.com/dataquail/chernabog/commit/0068356f01c4360d6dc6c088ca71e6cb67e65b0f))
* **sdk:** an organism parks, and a new run takes it up at its resume node ([#852](https://github.com/dataquail/chernabog/issues/852)) ([6e75f8d](https://github.com/dataquail/chernabog/commit/6e75f8dd8c142add04b3307009b0098819b0ddce))
* **sdk:** atoms raise their errors, and organisms say what each means ([#839](https://github.com/dataquail/chernabog/issues/839)) ([94a4c11](https://github.com/dataquail/chernabog/commit/94a4c11e834071059fe5d17b178412aa8681a3b7))
* **sdk:** every block an atom, and documents say what each error means ([#841](https://github.com/dataquail/chernabog/issues/841)) ([3e51b07](https://github.com/dataquail/chernabog/commit/3e51b07c72bd043668f62fd93380ee8e103fb408))
* **sdk:** molecules named by package and major, with contract and body hashes in the plan ([#846](https://github.com/dataquail/chernabog/issues/846)) ([4026776](https://github.com/dataquail/chernabog/commit/4026776bf655f5c5875e62869b334b3fcd5f9f0f))
* **sdk:** molecules, the layer between atoms and organisms ([#838](https://github.com/dataquail/chernabog/issues/838)) ([e1e040e](https://github.com/dataquail/chernabog/commit/e1e040eba8f36a1cd4dce4e6d1a3259057138bb4))
* **sdk:** one contract for atoms and molecules, passed in with no module state ([#842](https://github.com/dataquail/chernabog/issues/842)) ([b6b6c38](https://github.com/dataquail/chernabog/commit/b6b6c38b66c4ea8f6da60b070b62dc72d808ffc8))
* **sdk:** pr.merge says pending, and the review organisms park until CI settles ([#865](https://github.com/dataquail/chernabog/issues/865)) ([9eb85bc](https://github.com/dataquail/chernabog/commit/9eb85bc0ecc40d85e964dfb7c716fce5573a822d))
* **sdk:** read a molecule's remaining outcome without nesting under it ([#848](https://github.com/dataquail/chernabog/issues/848)) ([f7a0e50](https://github.com/dataquail/chernabog/commit/f7a0e50a16858898cc33f387ea04f74ef8eb051a))
* **sdk:** record atoms' contracts and refuse a change within a major ([#834](https://github.com/dataquail/chernabog/issues/834)) ([5489de7](https://github.com/dataquail/chernabog/commit/5489de7a3eb75d7193c8c249261f46192497f1c0))
* **sdk:** remove the blocks that waited within a run ([#880](https://github.com/dataquail/chernabog/issues/880)) ([fc00ecb](https://github.com/dataquail/chernabog/commit/fc00ecbba3ea63948e5b9a9a00f5cd35530e0981))
* **sdk:** the implement organism parks on CI, and no block parks a document's run ([#855](https://github.com/dataquail/chernabog/issues/855)) ([3ba5a44](https://github.com/dataquail/chernabog/commit/3ba5a44eadbb5cc55752d5eaf54670bbdcd61f1c))


### Bug Fixes

* **sdk:** a park names its persona, and the review organisms' parks are never stranded ([#866](https://github.com/dataquail/chernabog/issues/866)) ([e0398df](https://github.com/dataquail/chernabog/commit/e0398dfe750d5adf5703270c59612cc840fb8d90))
* **sdk:** in-run waits stay inside a spoke's bound, and a document reads its parks back ([#862](https://github.com/dataquail/chernabog/issues/862)) ([7022a48](https://github.com/dataquail/chernabog/commit/7022a482a49c37e380e45eceefbaa7a02f8577b9))

## [0.15.0](https://github.com/dataquail/chernabog/compare/sdk-v0.14.0...sdk-v0.15.0) (2026-12-04)


### Features

* **recipes:** the author lands what the reviewer App approved ([#794](https://github.com/dataquail/chernabog/issues/794)) ([#802](https://github.com/dataquail/chernabog/issues/802)) ([78dd12d](https://github.com/dataquail/chernabog/commit/78dd12dce4ba624d9cf7079372bd6fad960ac0cf))
* **sdk:** an App persona's own events don't wake it, and a pull request's label does ([#791](https://github.com/dataquail/chernabog/issues/791)) ([#798](https://github.com/dataquail/chernabog/issues/798)) ([e8f466b](https://github.com/dataquail/chernabog/commit/e8f466ba2424826111617c0062019df10fad746b))
* **sdk:** the reviewer App re-reviews a new head, and its label asks for a review from scratch ([#801](https://github.com/dataquail/chernabog/issues/801)) ([00b355a](https://github.com/dataquail/chernabog/commit/00b355ac705b2813f664bc5ffb43426e48a45140))
* **sdk:** the reviewer App reviews by its check, found by CI and its label ([#792](https://github.com/dataquail/chernabog/issues/792)) ([#800](https://github.com/dataquail/chernabog/issues/800)) ([85a94ba](https://github.com/dataquail/chernabog/commit/85a94bae34ac9fc88c141865b16cc7ea68021d48))


### Bug Fixes

* **recipes:** an epic reads its layers again when the review flow merged one it was landing ([#784](https://github.com/dataquail/chernabog/issues/784)) ([178a465](https://github.com/dataquail/chernabog/commit/178a4656b7f6841337bff12d2f9a1a1a0e849cda))
* **sdk:** merge an approved auto:ship pull request once its pending checks pass ([#785](https://github.com/dataquail/chernabog/issues/785)) ([d383aca](https://github.com/dataquail/chernabog/commit/d383acae83d8cccf607a5947579f5342f5c57ea4)), closes [#759](https://github.com/dataquail/chernabog/issues/759)

## [0.14.0](https://github.com/dataquail/chernabog/compare/sdk-v0.13.0...sdk-v0.14.0) (2026-11-29)


### ⚠ BREAKING CHANGES

* **sdk:** a flow document resumes at the phase it parked on; the compiler enforces the boundary ([#621](https://github.com/dataquail/chernabog/issues/621))
* **sdk:** every park site records a phase of its own ([#600](https://github.com/dataquail/chernabog/issues/600))
* **sdk:** a with-person record no longer keeps the data of the phase it left, and a hand-back no longer records that phase again. A flow that waited for its old phase to come back reads handed-back { from }.
* **sdk:** Events.baseCiCompleted is removed from @chernabog/sdk. A finished CI run routes as a ci-run item, which Events.ciRunCompleted (the epic) and Events.mergeCiCompleted (post-merge) declare. A repo's copied recipes move with chernabog recipes upgrade, which every repo already needs for the core 2.0.0 floor.
* **core:** PhaseTransition.from is a PhaseRead ({phase, version}), not a Phase; `progress anomalies --acknowledge` takes the records to acknowledge, `<item>@<version>`, repeated.
* **core:** Backfill.survey and Ledger.survey are effects, not functions of logins; a repo lists its personas under `personas:`.
* **sdk:** a flow parks with Phases.park, not awaitSignal; Plan.awaitAnswer takes the spec; Plan.propose no longer records proposed; epic.park requires epic and progress; a binary refuses an SDK from before this release.
* **sdk:** open pull requests from before phases were recorded need a record, which backfill writes. Released with backfill (the default), upgrade in this order: stop the daemon, upgrade, run `chernabog progress backfill --repo <repo> --write` on each repo, then start the daemon, so no tick reads a repo before its backfill. If a release with backfill comes first, run its backfill on each repo, let review runs in flight finish, then upgrade; its records carry no `reviewed`, so a pull request whose persona had only commented gets one first review instead of a re-review. A run in flight under a legacy key (pr-N-review-K, pr-N-changes-K) starts no second run on its pull request, since the sources skip a pull request a run owns and a CI plan reserves an item by its claim, but its next item has a record key. A review-asked record written before this release has no `reviewed`, so a review asked of it is a first review, whoever reviewed before.

### Features

* **cli:** chernabog progress backfill writes a record for every open item with none (ADR 21) ([#544](https://github.com/dataquail/chernabog/issues/544)) ([c7bebe6](https://github.com/dataquail/chernabog/commit/c7bebe684a5a388fcfe5d36c39642978d8a9aea2))
* **config:** a repo names its GitHub Apps, which flows act as and a pool names as app:reviewer ([#531](https://github.com/dataquail/chernabog/issues/531)) ([35b5275](https://github.com/dataquail/chernabog/commit/35b5275f6ac7a8f095235f4a614c8d1076eb52bc))
* **core:** a phase record says when it was written and carries data for the next run ([#529](https://github.com/dataquail/chernabog/issues/529)) ([0631dda](https://github.com/dataquail/chernabog/commit/0631ddaaa7527874433f079cbccd94fe93684889))
* **core:** one persona set, from the repo's committed config ([#551](https://github.com/dataquail/chernabog/issues/551)) ([428d916](https://github.com/dataquail/chernabog/commit/428d91654598db220c4997f35858f82ca73511ea))
* **core:** Progress.advance compares and sets on the version the writer read ([#554](https://github.com/dataquail/chernabog/issues/554)) ([9924472](https://github.com/dataquail/chernabog/commit/9924472c2e04a3db791f8682e0601e3ba9ebdfbc))
* **daemon:** a run that parks ends there, on a daemon as in a CI job ([#535](https://github.com/dataquail/chernabog/issues/535)) ([dec3378](https://github.com/dataquail/chernabog/commit/dec33787c599b7c0c2d710fbd6df5259657091ff))
* **runs:** the daemon runs no flow itself, and the foreground run, rehearse and ci run fold their own journal ([#696](https://github.com/dataquail/chernabog/issues/696)) ([8f35a08](https://github.com/dataquail/chernabog/commit/8f35a08546ca0ac495dd1f191cef66c72e0b7670))
* **sdk:** a finished CI run wakes only what waits on it ([#555](https://github.com/dataquail/chernabog/issues/555)) ([c38058b](https://github.com/dataquail/chernabog/commit/c38058b9685e8fae0606580a770ab3c72fc757c5))
* **sdk:** a flow document resumes at the phase it parked on; the compiler enforces the boundary ([#621](https://github.com/dataquail/chernabog/issues/621)) ([6b6f3b8](https://github.com/dataquail/chernabog/commit/6b6f3b87854b0372fa4572cf8801bd92f9bdac74))
* **sdk:** a park is always a record ([#550](https://github.com/dataquail/chernabog/issues/550)) ([5411cca](https://github.com/dataquail/chernabog/commit/5411cca5b4b0940b8bb315f416509a1a525476ac))
* **sdk:** a pull request that changes a feature file is handed to a person ([#596](https://github.com/dataquail/chernabog/issues/596)) ([821dbd1](https://github.com/dataquail/chernabog/commit/821dbd12767745d2326209c09575f8993e9f47c4))
* **sdk:** an adopted pull request's wait for CI parks on the issue's record, and every CI park counts ciTimeout from `since` (audit W5) ([#542](https://github.com/dataquail/chernabog/issues/542)) ([841ae94](https://github.com/dataquail/chernabog/commit/841ae946f50f4205d3b7d71021686e452da5b936))
* **sdk:** an epic task's pending CI leaves its lane and the epic parks with it (audit W7, task CI) ([#543](https://github.com/dataquail/chernabog/issues/543)) ([db7a663](https://github.com/dataquail/chernabog/commit/db7a663d1e1d8755455de824ac6bcf04a004cf19))
* **sdk:** an epic's stack refresh parks on its pending CI and resumes from the epic's record ([#546](https://github.com/dataquail/chernabog/issues/546)) ([31bf391](https://github.com/dataquail/chernabog/commit/31bf391ef7c564879cb9f09ecab35d5b9c84c42e))
* **sdk:** deprecate the wake-only sources Plan.answers and PullRequest.baseTurnedGreen ([#707](https://github.com/dataquail/chernabog/issues/707)) ([e85ab24](https://github.com/dataquail/chernabog/commit/e85ab24a7a3a6d964f240e4cd1ffc719524ca770)), closes [#694](https://github.com/dataquail/chernabog/issues/694)
* **sdk:** every park site records a phase of its own ([#600](https://github.com/dataquail/chernabog/issues/600)) ([c706dc3](https://github.com/dataquail/chernabog/commit/c706dc3c98c681ee9635469a9720324198ee3c19))
* **sdk:** handing an item to a person records a with-person phase; the needs-human label is its projection ([#595](https://github.com/dataquail/chernabog/issues/595)) ([1206b32](https://github.com/dataquail/chernabog/commit/1206b32c5cd005666546251cc43015139bfa18b0))
* **sdk:** one projector writes the status labels from the ledger; no flow writes one directly ([#632](https://github.com/dataquail/chernabog/issues/632)) ([c05d742](https://github.com/dataquail/chernabog/commit/c05d742acbd231de3d4e54e2e0f6adb6b9b12af9))
* **sdk:** one transition catalogue for the compiler and the ledger ([#552](https://github.com/dataquail/chernabog/issues/552)) ([4c5a464](https://github.com/dataquail/chernabog/commit/4c5a464aad6ff4b1d921c2d0b62777b7c51589ba))
* **sdk:** resolve-conflicts' wait for CI on its merge parks over the review phase and puts it back (audit W6) ([#541](https://github.com/dataquail/chernabog/issues/541)) ([e891a3f](https://github.com/dataquail/chernabog/commit/e891a3f3f42d76ff97637fd796c4717e370f2999))
* **sdk:** sources hold an item whose record has an unknown writer or an undeclared transition (ADR 21, decision 5) ([#548](https://github.com/dataquail/chernabog/issues/548)) ([78d8d0b](https://github.com/dataquail/chernabog/commit/78d8d0ba8115f95462204feb8e74f75eb0610681))
* **sdk:** the review sources read the record alone (audit S6, S7) ([#545](https://github.com/dataquail/chernabog/issues/545)) ([937d4d8](https://github.com/dataquail/chernabog/commit/937d4d884fc5c5b376b44494f9ef5f49102a02e1))


### Bug Fixes

* one phase thread that isn't a record holds only its own item ([#572](https://github.com/dataquail/chernabog/issues/572)) ([11b07c8](https://github.com/dataquail/chernabog/commit/11b07c8ae3d223772e250a20c5075d523cd7b8c9))
* **sdk:** a flow document parked on CI is taken up again at the node it parked on, from its record ([#537](https://github.com/dataquail/chernabog/issues/537)) ([c769c53](https://github.com/dataquail/chernabog/commit/c769c53a5d990051119fadb2160f089a12b6eb00))
* **sdk:** a flow document's plan answer and merge hold are taken up again at their node, from their record ([#538](https://github.com/dataquail/chernabog/issues/538)) ([6e52683](https://github.com/dataquail/chernabog/commit/6e52683b9670437015a4c0829a59ddca413ba29b))
* **sdk:** a hand-back records handed-back, never the phase the item left ([#602](https://github.com/dataquail/chernabog/issues/602)) ([7e4b9e6](https://github.com/dataquail/chernabog/commit/7e4b9e6a5edf2828521033a8e4a35fd3b341b9d1)), closes [#557](https://github.com/dataquail/chernabog/issues/557)
* **sdk:** a merge held in a CI job is taken up again once the base is green, or its hold runs out ([#533](https://github.com/dataquail/chernabog/issues/533)) ([d2a239d](https://github.com/dataquail/chernabog/commit/d2a239dec1c352ce862e338ef62298ab1e576ced))
* **sdk:** a plan parked in a CI job is taken up again once a person answers it, or nobody does in time ([#532](https://github.com/dataquail/chernabog/issues/532)) ([5184586](https://github.com/dataquail/chernabog/commit/51845865e3b6fcc064b4380be501a5d6bc6e0c5c))
* **sdk:** an adopted draft parked in a CI job is taken up again once it is ready or its time is up ([#530](https://github.com/dataquail/chernabog/issues/530)) ([c345905](https://github.com/dataquail/chernabog/commit/c345905d7b2e8d81d91126b5313a5f3b3f7cdd40))
* **sdk:** an epic parked between rounds is taken up again only once a layer changes, from its record ([#536](https://github.com/dataquail/chernabog/issues/536)) ([0175a97](https://github.com/dataquail/chernabog/commit/0175a9796523665c5b29ade58c5c99a288664e8f))
* **sdk:** end a CI wait once the pull request conflicts with its base ([#674](https://github.com/dataquail/chernabog/issues/674)) ([2b947f8](https://github.com/dataquail/chernabog/commit/2b947f8b90b6f6532184b49cc63d58976d407c9f))
* **sdk:** Implement.readied finds waiting runs by their awaiting-ready record, not the label ([#525](https://github.com/dataquail/chernabog/issues/525)) ([f9a1e4c](https://github.com/dataquail/chernabog/commit/f9a1e4c2fbdcd504036e48c2d9f9bb9cd297e955))
* **sdk:** issue, plan and epic sources read with-person from the record, not the needs-human label ([#606](https://github.com/dataquail/chernabog/issues/606)) ([0428070](https://github.com/dataquail/chernabog/commit/042807057009f2038ee88b19881547d94d564fe1))
* **sdk:** post-merge knows a merge was watched by its watched record, not the comment marker ([#539](https://github.com/dataquail/chernabog/issues/539)) ([7c415c5](https://github.com/dataquail/chernabog/commit/7c415c5b1dc574c718399173bb97a343c646c09b))
* **sdk:** post-merge parks on a merge commit's pending push CI and resumes from its record ([#540](https://github.com/dataquail/chernabog/issues/540)) ([d61318e](https://github.com/dataquail/chernabog/commit/d61318ec9cbb616934dbdcab7d5b42f2197c8c43))
* **sdk:** pull request sources read with-person from the record, not the needs-human label ([#607](https://github.com/dataquail/chernabog/issues/607)) ([b9fe002](https://github.com/dataquail/chernabog/commit/b9fe002996f76e22991a463a5050e4f8971c16c2))
* **sdk:** record a review's phase before posting it ([#704](https://github.com/dataquail/chernabog/issues/704)) ([00432e9](https://github.com/dataquail/chernabog/commit/00432e97879d2616d0cb03c92f6c090aca1234a5))
* **sdk:** take a parked plan up the same way in the recipe and the document ([#740](https://github.com/dataquail/chernabog/issues/740)) ([f959350](https://github.com/dataquail/chernabog/commit/f959350122c2b28dc85f213cd8180bdc21adf3c2)), closes [#710](https://github.com/dataquail/chernabog/issues/710)
* **sdk:** the author's session and a claim's facts come from the record, not comment markers ([#628](https://github.com/dataquail/chernabog/issues/628)) ([27fea09](https://github.com/dataquail/chernabog/commit/27fea0910d596c85af62bb1b73a59dd25145d618))
* **sdk:** the merge gate and the review flows read the reviewed sha from the record ([#599](https://github.com/dataquail/chernabog/issues/599)) ([b4bec3e](https://github.com/dataquail/chernabog/commit/b4bec3e8fdc5b0d5b42847e10979d7103e1c8399))
* **sdk:** the posted plan lives in the ledger; its comment is only for people ([#608](https://github.com/dataquail/chernabog/issues/608)) ([0784228](https://github.com/dataquail/chernabog/commit/078422842ef2fd6a264ebc1558495b858fb98769))
* **sdk:** the world is input, never record: a sabotage suite, a lint rule, and hand-backs a projection can't lose ([#633](https://github.com/dataquail/chernabog/issues/633)) ([8f6508a](https://github.com/dataquail/chernabog/commit/8f6508a919e310a4c2ecff0cde35f1d90d250943))

## [0.13.0](https://github.com/dataquail/chernabog/compare/sdk-v0.12.0...sdk-v0.13.0) (2026-11-16)


### Features

* **recipes:** address-review ends a CI job on its fix's pending CI and resumes from the record ([#516](https://github.com/dataquail/chernabog/issues/516)) ([0977189](https://github.com/dataquail/chernabog/commit/097718933d92706cb1f8b6b541c0750722a89dcd))
* **recipes:** implement ends a CI job on pending CI and resumes from the issue's record ([#515](https://github.com/dataquail/chernabog/issues/515)) ([0f21f25](https://github.com/dataquail/chernabog/commit/0f21f254bb78b425640c8f5abad4b988a7ef4980))
* **sdk:** a CI job's wait for CI parks on a record instead of polling ([#514](https://github.com/dataquail/chernabog/issues/514)) ([c9b1003](https://github.com/dataquail/chernabog/commit/c9b10037ec4402f4650858bfbd9d773a867965f4))

## [0.12.0](https://github.com/dataquail/chernabog/compare/sdk-v0.11.1...sdk-v0.12.0) (2026-11-10)


### Features

* **sdk:** declare the phases each source reads and block records, and check the gaps across flows ([#452](https://github.com/dataquail/chernabog/issues/452)) ([2acdc71](https://github.com/dataquail/chernabog/commit/2acdc717f96c0a96b2de1db71d083dbda77534bb))
* **sdk:** flows declare the GitHub events that wake them, and a workflow's on: block is built from them ([#466](https://github.com/dataquail/chernabog/issues/466)) ([04948af](https://github.com/dataquail/chernabog/commit/04948af6f4cfb91edf78ac10166612c42de730c0))
* **sdk:** run the review loop on recorded phases ([#454](https://github.com/dataquail/chernabog/issues/454)) ([561f1d5](https://github.com/dataquail/chernabog/commit/561f1d5324fc50519473a84398c80cf9b90d677d))

## [0.11.1](https://github.com/dataquail/chernabog/compare/sdk-v0.11.0...sdk-v0.11.1) (2026-11-09)


### Bug Fixes

* **sdk:** claim a task on what its layer below merged into, once that one has ([#440](https://github.com/dataquail/chernabog/issues/440)) ([9bbaf27](https://github.com/dataquail/chernabog/commit/9bbaf278b0731dba96962a1538ad099cc6df3bc2))

## [0.11.0](https://github.com/dataquail/chernabog/compare/sdk-v0.10.0...sdk-v0.11.0) (2026-11-08)


### Features

* **dashboard:** draw a flow's plan on the flows page ([#435](https://github.com/dataquail/chernabog/issues/435)) ([2ee978c](https://github.com/dataquail/chernabog/commit/2ee978c96eb3cf30b6ab9af14d4a9b896a526d9b))
* **recipes:** compile flow documents with `chernabog recipes compile` ([#368](https://github.com/dataquail/chernabog/issues/368)) ([ba59ac1](https://github.com/dataquail/chernabog/commit/ba59ac135dc48c612f3b8b500e2929f210054ff3))
* **recipes:** flow documents run a team's own stage from .chernabog/stages/ ([#389](https://github.com/dataquail/chernabog/issues/389)) ([93d557c](https://github.com/dataquail/chernabog/commit/93d557ca8ee572b67e057be9e6f6d00ef4168f01))
* **recipes:** order rules for flow documents, and `chernabog recipes blocks` ([#369](https://github.com/dataquail/chernabog/issues/369)) ([81e3915](https://github.com/dataquail/chernabog/commit/81e39155d0c40031982fd8c13eb9757fa8bdf28b))
* **runs:** record where in its plan each step of a run ran, its branches and its ends ([#432](https://github.com/dataquail/chernabog/issues/432)) ([15a60fa](https://github.com/dataquail/chernabog/commit/15a60fa642c1a23bf6826734265545466375a263))
* **sdk:** add pr.readyForPerson, which gives a pull request to a person as a success ([#416](https://github.com/dataquail/chernabog/issues/416)) ([567ab40](https://github.com/dataquail/chernabog/commit/567ab40002f4e08469f55c3e183efab43ec9461e))
* **sdk:** compile a flow document's plan, and carry it on the flow ([#431](https://github.com/dataquail/chernabog/issues/431)) ([75c1b54](https://github.com/dataquail/chernabog/commit/75c1b54a8b9a6f1ea7ff3f3bc859fb2543cd99f3)), closes [#423](https://github.com/dataquail/chernabog/issues/423)
* **sdk:** compile flow documents to flows, for implement and review ([#366](https://github.com/dataquail/chernabog/issues/366)) ([d632909](https://github.com/dataquail/chernabog/commit/d632909dd33957ffe59f3bdc9be43da99fe3f07b))
* **sdk:** compile the epic as a flow document ([#367](https://github.com/dataquail/chernabog/issues/367)) ([93b90aa](https://github.com/dataquail/chernabog/commit/93b90aadcdfe2e144974d255588ccd833e66038d))
* **sdk:** let pr.open open a draft pull request ([#415](https://github.com/dataquail/chernabog/issues/415)) ([ce77ebc](https://github.com/dataquail/chernabog/commit/ce77ebc044db0a82bad5191653b3db7d258f4bc1))
* **sdk:** say which subjects each block suits, in recipes blocks and in check ([#417](https://github.com/dataquail/chernabog/issues/417)) ([75e7290](https://github.com/dataquail/chernabog/commit/75e729043b9e6a55524f696e1a3ab80dd4200e0a))
* **sdk:** suggest the nearest block, source, outcome or stage a document misnames ([#413](https://github.com/dataquail/chernabog/issues/413)) ([4c554d0](https://github.com/dataquail/chernabog/commit/4c554d0b210a4c986a142ee1b15ae488cfc8baa7))
* **sdk:** write the address-review recipe as a flow document ([#391](https://github.com/dataquail/chernabog/issues/391)) ([16a8030](https://github.com/dataquail/chernabog/commit/16a803049dad23a8c1e9dd7ab8928438a21c2fbd))
* **sdk:** write the human-initiated recipe as a flow document ([#394](https://github.com/dataquail/chernabog/issues/394)) ([432bda5](https://github.com/dataquail/chernabog/commit/432bda5c1878bd0fab35f4562a5e0b52ffa92e36))
* **sdk:** write the plan recipe as a flow document ([#395](https://github.com/dataquail/chernabog/issues/395)) ([bba394d](https://github.com/dataquail/chernabog/commit/bba394d59e345fd8fe3c0216544278a4131df0a4))
* **sdk:** write the post-merge recipe as a flow document ([#393](https://github.com/dataquail/chernabog/issues/393)) ([f938cc5](https://github.com/dataquail/chernabog/commit/f938cc5fe73e95adde696b5f37be3a950e2fd6ad))
* **sdk:** write the re-review recipe as a flow document ([#390](https://github.com/dataquail/chernabog/issues/390)) ([af50c71](https://github.com/dataquail/chernabog/commit/af50c71446f43fef393e46a86815996bb61da8dc))
* **sdk:** write the resolve-conflicts recipe as a flow document ([#392](https://github.com/dataquail/chernabog/issues/392)) ([a6e348d](https://github.com/dataquail/chernabog/commit/a6e348d9e514044368830ac0967e5ba698d2bdd9))


### Bug Fixes

* **sdk:** order check carries open work across rounds, and walks each state once ([#388](https://github.com/dataquail/chernabog/issues/388)) ([58c5e17](https://github.com/dataquail/chernabog/commit/58c5e17f89fa2e0a04828e3d98670e6b78ab2400))
* **sdk:** refuse a block or source name defined twice in the catalogue ([#387](https://github.com/dataquail/chernabog/issues/387)) ([bb490a5](https://github.com/dataquail/chernabog/commit/bb490a5b731768b958968291f9340adcfc9159fb)), closes [#374](https://github.com/dataquail/chernabog/issues/374)
* **sdk:** say what fresh agents couldn't act on when writing a flow document ([#396](https://github.com/dataquail/chernabog/issues/396)) ([02c71a6](https://github.com/dataquail/chernabog/commit/02c71a68aaf16a40e2c9c1d479d0d6955d5841bc))

## [0.10.0](https://github.com/dataquail/chernabog/compare/sdk-v0.9.0...sdk-v0.10.0) (2026-11-04)


### Features

* **runs:** steps' ends and outcomes, a flow's lanes, and run log lines tagged with their step ([#351](https://github.com/dataquail/chernabog/issues/351)) ([871584c](https://github.com/dataquail/chernabog/commit/871584c555c2674a5c7b5afe2c82795516a032ef))


### Bug Fixes

* **recipes:** resolve-conflicts records a squash-merged layer below before merging its base ([#347](https://github.com/dataquail/chernabog/issues/347)) ([94b5d7d](https://github.com/dataquail/chernabog/commit/94b5d7d2793797442d2fa46f792d71e449600101))

## [0.9.0](https://github.com/dataquail/chernabog/compare/sdk-v0.8.1...sdk-v0.9.0) (2026-11-01)


### Features

* hold an approved merge while CI on the base branch is red, rather than handing the pull request to a person ([#292](https://github.com/dataquail/chernabog/issues/292)) ([0ec429b](https://github.com/dataquail/chernabog/commit/0ec429b4ababedae53b6ee0ba4a0546a0e0cfe8a))


### Bug Fixes

* **recipes:** a re-review requests changes only for a blocking finding, and fixes keep the pull request's description current ([#337](https://github.com/dataquail/chernabog/issues/337)) ([c545d57](https://github.com/dataquail/chernabog/commit/c545d571df549c91806f00882e66086f2c5b8e36))
* the pre-commit hook runs the fast checks, not the tests, so an agent's commit lands before it answers ([#199](https://github.com/dataquail/chernabog/issues/199)) ([e4b56a8](https://github.com/dataquail/chernabog/commit/e4b56a89d13f29e4e9765a632a4ecd52979c8d3f)), closes [#198](https://github.com/dataquail/chernabog/issues/198)

## [0.8.1](https://github.com/dataquail/chernabog/compare/sdk-v0.8.0...sdk-v0.8.1) (2026-10-30)


### Bug Fixes

* **recipes:** a repo that checks its titles gets conventional commits, and CI fixes edit a failing title ([#247](https://github.com/dataquail/chernabog/issues/247)) ([6e7c51a](https://github.com/dataquail/chernabog/commit/6e7c51a9daf3aad93ea7dc3a66c8ddcf868ed7de))
* **recipes:** an epic task whose layer below merges mid-task opens on the branch that layer merged into ([#265](https://github.com/dataquail/chernabog/issues/265)) ([114033d](https://github.com/dataquail/chernabog/commit/114033db536953a9c8a399bc13e0ef31c2aa684b))

## [0.8.0](https://github.com/dataquail/chernabog/compare/sdk-v0.7.0...sdk-v0.8.0) (2026-10-30)


### ⚠ BREAKING CHANGES

* @chernabog/core is the binary's contract with every repo's flows, and each repo runs the @chernabog/sdk it pins ([#167](https://github.com/dataquail/chernabog/issues/167))

### Features

* @chernabog/core is the binary's contract with every repo's flows, and each repo runs the @chernabog/sdk it pins ([#167](https://github.com/dataquail/chernabog/issues/167)) ([4c9db37](https://github.com/dataquail/chernabog/commit/4c9db376061ce357cd9ceddfd367aa94210bfa07))
* a run names the subjects it touched, instead of the engine recording its pull request ([#210](https://github.com/dataquail/chernabog/issues/210)) ([799e427](https://github.com/dataquail/chernabog/commit/799e427c7aac4edec0e6b833b1ebdbc30bad232a))
* a trigger can report an item as held, with a reason, and status shows it ([#183](https://github.com/dataquail/chernabog/issues/183)) ([ac588bf](https://github.com/dataquail/chernabog/commit/ac588bf6790ce91e96f937249ca207b8c1dfd5b8))
* CI is read as checks and statuses, the SDK decides the verdict, and cancel leaves labels to markers ([#217](https://github.com/dataquail/chernabog/issues/217)) ([caf8574](https://github.com/dataquail/chernabog/commit/caf85743f1fac8432f205baddfb26fe308a7e02c))
* claims are leases: the daemon renews its runs' claims, an expired one can be taken over, and a run that lost its claim ends as lost ([#169](https://github.com/dataquail/chernabog/issues/169)) ([7d90433](https://github.com/dataquail/chernabog/commit/7d90433ba3db386135d7dbdefcb299ad030fa2bc))
* Epic.tasks works out which of an epic's tasks are ready, the base each stacks on, and why the rest wait ([#187](https://github.com/dataquail/chernabog/issues/187)) ([36ff85f](https://github.com/dataquail/chernabog/commit/36ff85f187b1f566c534c8009808d4dc2a53a864))
* flows declare their own settings, and core's settings are only the engine's ([#214](https://github.com/dataquail/chernabog/issues/214)) ([0037fdd](https://github.com/dataquail/chernabog/commit/0037fddf168d4144a716e301979637d13b1537e7))
* implement adopts an open pull request that already closes its issue, instead of implementing it again ([#191](https://github.com/dataquail/chernabog/issues/191)) ([425803c](https://github.com/dataquail/chernabog/commit/425803c5d190cef04eddc0bba7f5df8af680846a))
* Implement and Hybrid blocks take a base branch per item, not only repo.baseBranch ([#168](https://github.com/dataquail/chernabog/issues/168)) ([1f716ea](https://github.com/dataquail/chernabog/commit/1f716eabe15863f27173ca083a54fed355080c1e))
* markers: a run registers what it put on an item, and the daemon takes it off however the run ends ([#164](https://github.com/dataquail/chernabog/issues/164)) ([fdca485](https://github.com/dataquail/chernabog/commit/fdca4854162d396cec044d9589fc6352c0207600))
* **recipes:** an epic recipe that implements an epic's tasks as stacked pull requests ([#193](https://github.com/dataquail/chernabog/issues/193)) ([0fe6ebd](https://github.com/dataquail/chernabog/commit/0fe6ebd023a2ef5e0fa87b9a4209222ece449ca7))
* **recipes:** an epic with ship set lands its layers, bottom to top, once each is approved ([#220](https://github.com/dataquail/chernabog/issues/220)) ([e614164](https://github.com/dataquail/chernabog/commit/e614164a5bbbac95175d439e97dabdb0f1b93a9e))
* **recipes:** the epic run carries a lower layer's change up its stack ([#197](https://github.com/dataquail/chernabog/issues/197)) ([d528b27](https://github.com/dataquail/chernabog/commit/d528b278b6bcc026851cf18f9eb9fd7a95590e8d))
* routing is the flow's decision, not the engine's ([#215](https://github.com/dataquail/chernabog/issues/215)) ([805af1a](https://github.com/dataquail/chernabog/commit/805af1afb5cccbd2aacfad998771aa3d032bf7cc)), closes [#204](https://github.com/dataquail/chernabog/issues/204)
* runs whose issue or pull request goes away end as superseded (flows' stillValid, checked by the daemon) ([#160](https://github.com/dataquail/chernabog/issues/160)) ([c0bbcfb](https://github.com/dataquail/chernabog/commit/c0bbcfbcd76c5f7c1a85c15bc95b0a8e755fd858))
* **sdk:** an approval survives a head that only merged in its base ([#184](https://github.com/dataquail/chernabog/issues/184)) ([8a6c44f](https://github.com/dataquail/chernabog/commit/8a6c44f66cb9c082499c5325396117004fe3721e))
* **sdk:** implement holds a blocked issue, and leaves an epic run's tasks to it ([#188](https://github.com/dataquail/chernabog/issues/188)) ([4f66c12](https://github.com/dataquail/chernabog/commit/4f66c121764859caa0b31a893f09d05bdd0379b2)), closes [#177](https://github.com/dataquail/chernabog/issues/177)
* **sdk:** Stack.refreshLayer brings a layer whose base moved up to date and adjusts it, outside the review rounds ([#189](https://github.com/dataquail/chernabog/issues/189)) ([205ab4c](https://github.com/dataquail/chernabog/commit/205ab4c2f4314585baf3ae81e751385b3e400d2f))
* **sdk:** Stack.syncBase merges a layer's moved base in, including a squash-merged layer below ([#186](https://github.com/dataquail/chernabog/issues/186)) ([1487c3f](https://github.com/dataquail/chernabog/commit/1487c3f69a5fae456f84f1bd5f0b72df2ab3d5bb))
* the config branch is GitHub's default, and a flow's work targets its own base ([#216](https://github.com/dataquail/chernabog/issues/216)) ([4a4ffd5](https://github.com/dataquail/chernabog/commit/4a4ffd5c0bb81aa58c232c339f07827d006258be))


### Bug Fixes

* a worktree left by an earlier run is reset to the claimed branch, so implement's push no longer fails with stale info ([#159](https://github.com/dataquail/chernabog/issues/159)) ([9552a27](https://github.com/dataquail/chernabog/commit/9552a27ae3562b6f82f56adc447e8b8e6279f24a))
* **recipes:** an approved layer of a stack waits for the layer below, rather than going to a person ([#219](https://github.com/dataquail/chernabog/issues/219)) ([4f450ab](https://github.com/dataquail/chernabog/commit/4f450ab73f79751a630e7c30ecd0594c0726519b))
* review, address-review and merge treat a pull request stacked on another branch as a layer ([#185](https://github.com/dataquail/chernabog/issues/185)) ([9b834b8](https://github.com/dataquail/chernabog/commit/9b834b8e06b5c52a76de925183a106fbea643c82))
* **sdk:** addressing a review stops for a person when the author leaves edits uncommitted ([#194](https://github.com/dataquail/chernabog/issues/194)) ([657528d](https://github.com/dataquail/chernabog/commit/657528dfc6288a348a27585cab9f11f964e6d2a6)), closes [#192](https://github.com/dataquail/chernabog/issues/192)

## [0.7.0](https://github.com/dataquail/chernabog/compare/sdk-v0.6.0...sdk-v0.7.0) (2026-10-28)


### ⚠ BREAKING CHANGES

* after upgrading, an enrolled repo's implement and human-initiated flows (and any flow of its own that calls Implement.claim or Hybrid.claim) take a claim ref that only Claims.releasing lets go when the run ends. Update them with `chernabog recipes diff` / `recipes add`, or wrap the run in `Claims.releasing(Claims.issue(issue))`, then `chernabog trust` the repo. Until then, `chernabog cancel <run>` on the run a skip names deletes the claim ref it left.

### Features

* a person's Yes, not the agent, opens the pull request on the hybrid path ([#128](https://github.com/dataquail/chernabog/issues/128)) ([5f6e7c9](https://github.com/dataquail/chernabog/commit/5f6e7c9fd8477f8e16ff2cf821ee156f1841700e))
* a plan recipe: an agent turns a spec issue into an epic of ordered sub-issues ([#140](https://github.com/dataquail/chernabog/issues/140)) ([28e264f](https://github.com/dataquail/chernabog/commit/28e264f2858673f57c5eac7a0b35a3a7c7f9a76d))
* claims are refs of their own, apart from the work branch ([#139](https://github.com/dataquail/chernabog/issues/139)) ([3fe9282](https://github.com/dataquail/chernabog/commit/3fe928220e25992096408a697641b8bff4bde5cf))
* **recipes:** recipes as packages: @chernabog/recipes on its own cadence, company recipe packages, and flows that import a recipe ([#130](https://github.com/dataquail/chernabog/issues/130)) ([1d076c5](https://github.com/dataquail/chernabog/commit/1d076c5087bc48f18d91604878369354a1e21711))
* rehearse a flow end to end on a scratch repo, with stand-ins for the agent ([#121](https://github.com/dataquail/chernabog/issues/121)) ([c909932](https://github.com/dataquail/chernabog/commit/c909932e0fa210cafe90871d0469a37eff6efc8a))

## [0.6.0](https://github.com/dataquail/chernabog/compare/sdk-v0.5.0...sdk-v0.6.0) (2026-10-23)


### ⚠ BREAKING CHANGES

* flows that let errors through no longer compile, and GitHub.merge fails with MergeRefused instead of returning MergeOutcome. Repos move their baked flows with `chernabog recipes diff`.

### Features

* a flow with no trigger is manual, and runs only when a person names its work ([#74](https://github.com/dataquail/chernabog/issues/74)) ([#111](https://github.com/dataquail/chernabog/issues/111)) ([2e1c539](https://github.com/dataquail/chernabog/commit/2e1c5394eafe9473819a21c4174b9a13fa56ef96))
* let a person's session push changes to humanOnlyPaths on the hybrid path ([#72](https://github.com/dataquail/chernabog/issues/72)) ([#73](https://github.com/dataquail/chernabog/issues/73)) ([9b0d0a3](https://github.com/dataquail/chernabog/commit/9b0d0a391f3811b815278f622534d45a84724068))
* typed SDK errors; flows handle the work's errors, and setup errors stop a persona before its flows run ([#75](https://github.com/dataquail/chernabog/issues/75)) ([#78](https://github.com/dataquail/chernabog/issues/78)) ([d6cc447](https://github.com/dataquail/chernabog/commit/d6cc4472f1ce24624db8091ba21991964ac6c126))

## [0.5.0](https://github.com/dataquail/chernabog/compare/sdk-v0.4.0...sdk-v0.5.0) (2026-10-22)


### ⚠ BREAKING CHANGES

* remove the SDK's whole workflows and review-loop triggers; the recipes write them out ([#67](https://github.com/dataquail/chernabog/issues/67)) (#69)
* opt-in flow recipes, baked into the repo as code, chosen at init and later ([#67](https://github.com/dataquail/chernabog/issues/67)) (#68)
* the fix flow is gone, with Review.fixTrigger, Review.fixWorkflow, Review.FixItem and the fix prompt; address-review replaces them.
* the ship flow and the label-driven review loop are gone, with Review.labelVerdict, Review.reviewRound and Review.cleanUp; Review.trigger and Review.workflow now work from review requests. limits.reviewRounds defaults to 1.

### Features

* act as several GitHub personas from one daemon ([#56](https://github.com/dataquail/chernabog/issues/56)) ([e83ddfe](https://github.com/dataquail/chernabog/commit/e83ddfed61b7ca33a58b5e73eb0a51a5d1ae68c2))
* answer a review that requests changes in the author's session, with address-review ([#54](https://github.com/dataquail/chernabog/issues/54)) ([#65](https://github.com/dataquail/chernabog/issues/65)) ([770505c](https://github.com/dataquail/chernabog/commit/770505c1f22cfda81d20148162a4e10b198e5494))
* keep each persona's flow choices in machine config, keyed by repo slug ([#50](https://github.com/dataquail/chernabog/issues/50)) ([#60](https://github.com/dataquail/chernabog/issues/60)) ([9f2c65e](https://github.com/dataquail/chernabog/commit/9f2c65ea27cbbbc42adeecb59db43173b8bf1114))
* opt-in flow recipes, baked into the repo as code, chosen at init and later ([#67](https://github.com/dataquail/chernabog/issues/67)) ([#68](https://github.com/dataquail/chernabog/issues/68)) ([a1d6db3](https://github.com/dataquail/chernabog/commit/a1d6db3602d5cbfdf24527ce60ca26a963f27bcf))
* remove the SDK's whole workflows and review-loop triggers; the recipes write them out ([#67](https://github.com/dataquail/chernabog/issues/67)) ([#69](https://github.com/dataquail/chernabog/issues/69)) ([0c0207a](https://github.com/dataquail/chernabog/commit/0c0207a9530e8745106e528516e8690e9b9a736a))
* review through GitHub review requests, with a reviewer pool, review and re-review ([#53](https://github.com/dataquail/chernabog/issues/53)) ([#64](https://github.com/dataquail/chernabog/issues/64)) ([4599fb4](https://github.com/dataquail/chernabog/commit/4599fb415b05ac44caeb995156564bd93fb0ed62))
* start an issue with a person on the hybrid path, with a human-initiated flow a repo writes itself ([#66](https://github.com/dataquail/chernabog/issues/66)) ([0122fd8](https://github.com/dataquail/chernabog/commit/0122fd8ca4d514c804cb7cbdf36c9a3af840b9e4))

## [0.4.0](https://github.com/dataquail/chernabog/compare/sdk-v0.3.1...sdk-v0.4.0) (2026-10-20)


### Features

* give a flow's steps their own agents by role ([#38](https://github.com/dataquail/chernabog/issues/38)) ([3c1293e](https://github.com/dataquail/chernabog/commit/3c1293e94adbc5be78a365d2092deccbf955f11f))
* key a flow by its own label, and let a run own its pull request ([#39](https://github.com/dataquail/chernabog/issues/39)) ([80ea827](https://github.com/dataquail/chernabog/commit/80ea8274c41efc8ff90e6bb539368031c64be9c1))
* PullRequest.merge, which merges only when that is safe ([#41](https://github.com/dataquail/chernabog/issues/41)) ([55559d1](https://github.com/dataquail/chernabog/commit/55559d1ea8685ced3a8644eb2f09b6da5c6a3af2))
* run a review without relabelling, and hand off without needs-review ([#37](https://github.com/dataquail/chernabog/issues/37)) ([1f4495e](https://github.com/dataquail/chernabog/commit/1f4495e5e9cb8f46d143ecb74c773b4cbe63634c))
* steps to re-check a review and to consider its findings ([#40](https://github.com/dataquail/chernabog/issues/40)) ([5f45794](https://github.com/dataquail/chernabog/commit/5f457946c87029d53aa4f328513ab22ff1c99894))

## [0.3.1](https://github.com/dataquail/chernabog/compare/sdk-v0.3.0...sdk-v0.3.1) (2026-10-20)


### Bug Fixes

* keep Orca sessions alive while they run, and hand failed runs to a person ([#28](https://github.com/dataquail/chernabog/issues/28)) ([bb1902d](https://github.com/dataquail/chernabog/commit/bb1902de03f467e4362e00639c47a801212eb010))

## [0.3.0](https://github.com/dataquail/chernabog/compare/sdk-v0.2.0...sdk-v0.3.0) (2026-10-20)


### Features

* log a Claude account in with a token from an environment variable ([#21](https://github.com/dataquail/chernabog/issues/21)) ([b566281](https://github.com/dataquail/chernabog/commit/b56628102c9a8dee19aac3e67b3ffde68c9c9234))

## [0.2.0](https://github.com/dataquail/chernabog/compare/sdk-v0.1.0...sdk-v0.2.0) (2026-10-20)


### Features

* route work to machines by assignee or requested reviewer ([#19](https://github.com/dataquail/chernabog/issues/19)) ([4aa9cbe](https://github.com/dataquail/chernabog/commit/4aa9cbe0652a1907e03c79f5004db184802c3595)), closes [#18](https://github.com/dataquail/chernabog/issues/18)

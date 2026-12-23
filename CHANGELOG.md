# Changelog

## [0.23.0](https://github.com/dataquail/chernabog/compare/v0.22.0...v0.23.0) (2026-12-23)


### Features

* **cli:** chernabog gc sweeps the worktrees of finished work now ([#926](https://github.com/dataquail/chernabog/issues/926)) ([#934](https://github.com/dataquail/chernabog/issues/934)) ([06ede7b](https://github.com/dataquail/chernabog/commit/06ede7b95cf6f12a8afcbaee8e484312541b3fdc))
* **recipes:** resolve-conflicts closes superseded pull requests and redoes semantic conflicts ([#923](https://github.com/dataquail/chernabog/issues/923)) ([2c7ecb1](https://github.com/dataquail/chernabog/commit/2c7ecb123f8bbfbed0bc4457f418ea94a8d2605b)), closes [#911](https://github.com/dataquail/chernabog/issues/911)
* **runs:** the daemon removes the worktrees of finished work ([#926](https://github.com/dataquail/chernabog/issues/926)) ([#933](https://github.com/dataquail/chernabog/issues/933)) ([da1324e](https://github.com/dataquail/chernabog/commit/da1324e7e8596aadde727b1801921619fadcb85c))
* **runs:** the sweep of finished work removes snapshots nothing runs from ([#926](https://github.com/dataquail/chernabog/issues/926)) ([#935](https://github.com/dataquail/chernabog/issues/935)) ([b94d88f](https://github.com/dataquail/chernabog/commit/b94d88ff02954d22c0c3fc7370c23933f52eb4a3))
* **sdk:** an arbiter settles review dead ends before a person is asked ([#922](https://github.com/dataquail/chernabog/issues/922)) ([4fde827](https://github.com/dataquail/chernabog/commit/4fde827a7706d335355458617b18085eace1e280))
* **sdk:** implement proceeds on stated assumptions instead of asking ([#939](https://github.com/dataquail/chernabog/issues/939)) ([d440f0e](https://github.com/dataquail/chernabog/commit/d440f0e16ccdd420bf319dd157c3d581f8756765)), closes [#912](https://github.com/dataquail/chernabog/issues/912)
* **sdk:** implement's pull requests ship by default, unless the issue is labelled hold ([#917](https://github.com/dataquail/chernabog/issues/917)) ([05d96b2](https://github.com/dataquail/chernabog/commit/05d96b2c4c792b79e6c661086aad18eb909eed8e)), closes [#914](https://github.com/dataquail/chernabog/issues/914)
* **triage:** person only for what a person alone can do; queue known issues; requeue stranded items ([#938](https://github.com/dataquail/chernabog/issues/938)) ([8b7a094](https://github.com/dataquail/chernabog/commit/8b7a09482f9ed4ccc6fa79952cf67aa89cd00035)), closes [#913](https://github.com/dataquail/chernabog/issues/913)
* **trust:** trust a new tree automatically when only fromRepo packages changed, through persona-approved merges (opt-in) ([#928](https://github.com/dataquail/chernabog/issues/928)) ([56f40e2](https://github.com/dataquail/chernabog/commit/56f40e23550ad9979c6194a60282815e118ea9f8)), closes [#924](https://github.com/dataquail/chernabog/issues/924)


### Bug Fixes

* **cli:** a spoke never exits non-zero silently, and its park survives a failed poll ([#950](https://github.com/dataquail/chernabog/issues/950)) ([55e1012](https://github.com/dataquail/chernabog/commit/55e1012240e57c051a3fb8962d09f9fcf5645bcc))

## [0.22.0](https://github.com/dataquail/chernabog/compare/v0.21.0...v0.22.0) (2026-12-08)


### Features

* a triage organism that diagnoses failed runs and routes each root cause ([#897](https://github.com/dataquail/chernabog/issues/897)) ([de4cbac](https://github.com/dataquail/chernabog/commit/de4cbac9a2d1e42565f560771305cf8eaa37bc8d))
* **platform:** a repo's .chernabog/ can run packages its own tree holds ([#895](https://github.com/dataquail/chernabog/issues/895)) ([113ac85](https://github.com/dataquail/chernabog/commit/113ac8569f5daf7d419fd1d4b6181418d2428f14))
* **trust:** review and trust a repo's .chernabog/ from the dashboard ([#896](https://github.com/dataquail/chernabog/issues/896)) ([ef0a64b](https://github.com/dataquail/chernabog/commit/ef0a64bcd53ad1a5be1da169c56096b8511cc77e))


### Bug Fixes

* **ci:** release check round-trips the PR body as release-please does ([#894](https://github.com/dataquail/chernabog/issues/894)) ([81ca5c2](https://github.com/dataquail/chernabog/commit/81ca5c2fb693beef9f7ebe8a5b608fa51a030dd3))
* **runs:** an interrupted run lets go of its claim refs ([#889](https://github.com/dataquail/chernabog/issues/889)) ([495c7b5](https://github.com/dataquail/chernabog/commit/495c7b52f44091679f66440028739895c3f3c8e7))
* **runs:** cancel releases the claim refs a run's markers name ([#890](https://github.com/dataquail/chernabog/issues/890)) ([16a45b4](https://github.com/dataquail/chernabog/commit/16a45b4879454a115100a0ee5bec46dfe94517f2)), closes [#833](https://github.com/dataquail/chernabog/issues/833)
* **sdk:** Compose.check says a park must carry a field of the step its resume node is inside ([#892](https://github.com/dataquail/chernabog/issues/892)) ([3ac193a](https://github.com/dataquail/chernabog/commit/3ac193ab3bb0ed15e13f12ea3ff27f878f4ea682)), closes [#877](https://github.com/dataquail/chernabog/issues/877)
* **test:** compile the organism snapshot with a placeholder version ([#891](https://github.com/dataquail/chernabog/issues/891)) ([75d91a3](https://github.com/dataquail/chernabog/commit/75d91a36a1de5dc27a4cb98fc483b68abee8e1b3)), closes [#882](https://github.com/dataquail/chernabog/issues/882)
* **test:** published-compat copies and compiles a recipe package's flow documents ([#886](https://github.com/dataquail/chernabog/issues/886)) ([d3c55fe](https://github.com/dataquail/chernabog/commit/d3c55fee0cfc7829918122f80c132751dffa4c8e))

## [0.21.0](https://github.com/dataquail/chernabog/compare/v0.20.3...v0.21.0) (2026-12-07)


### ⚠ BREAKING CHANGES

* **sdk:** a flow document that uses any of these blocks no longer compiles: author.waitForCi, author.localGate, author.push, ci.waitPreparing, pr.awaitReady, conflict.localGate, conflict.push, conflict.waitForCi, hybrid.localGate, hybrid.push, hybrid.waitForCi, epic.park, merged.awaitCi and plan.awaitAnswer. Use the organisms' forms: ci.read or ci.await with a park, pr.readDraft and a park on awaiting-ready, epic.recordWaiting and a park, merged.readCi and a park, plan.readAnswer and a park, and gate.local with branch.push (or the change.check molecule).
* **recipes:** @chernabog/recipes ships no TypeScript flows. A repo whose config.yaml imports one (flows.<name>.from: "@chernabog/recipes/<name>") fails to load once it updates the package; copy the organism instead. pr.baseSettled raises StepFailed alone.
* **sdk:** pr.merge and the pr.landing molecule have a pending outcome a document must route. Neither has been released.
* **sdk:** the implement organism parks on CI, and no block parks a document's run ([#855](https://github.com/dataquail/chernabog/issues/855))
* **sdk:** every block an atom, and documents say what each error means ([#841](https://github.com/dataquail/chernabog/issues/841))
* **sdk:** atoms raise their errors, and organisms say what each means ([#839](https://github.com/dataquail/chernabog/issues/839))

### Features

* **dashboard:** draw a molecule's call as a box that opens into its steps ([#845](https://github.com/dataquail/chernabog/issues/845)) ([6b2a99c](https://github.com/dataquail/chernabog/commit/6b2a99cbbe7d3984f89d3dc6c77602df601eb6aa))
* **recipes:** a recipe may be a flow document, which a repo copies and compiles ([#870](https://github.com/dataquail/chernabog/issues/870)) ([2e73421](https://github.com/dataquail/chernabog/commit/2e73421dec9eb359160d798ad03ca69299b6d45b))
* **recipes:** compile installs an alias per molecule major and holds each to its recorded contract ([#847](https://github.com/dataquail/chernabog/issues/847)) ([ed354fd](https://github.com/dataquail/chernabog/commit/ed354fde0ed321508c8934e133731c06b3519c80))
* **recipes:** recipes compile resolves molecules from the repo and its packages ([#844](https://github.com/dataquail/chernabog/issues/844)) ([d9b51a2](https://github.com/dataquail/chernabog/commit/d9b51a283259093c5fd397ad413a4bbfb3e905f1))
* **recipes:** the address-review organism parks on its fix's CI and asks the reviewer again ([#863](https://github.com/dataquail/chernabog/issues/863)) ([9824040](https://github.com/dataquail/chernabog/commit/9824040f6580a8971a21aef0e3c4102aad982729))
* **recipes:** the epic organism parks on its waiting record between rounds ([#878](https://github.com/dataquail/chernabog/issues/878)) ([ef03f65](https://github.com/dataquail/chernabog/commit/ef03f65fcf5725ec967ab0df61e678ae7c74b241))
* **recipes:** the human-initiated and land organisms, with ci.await held inside a run's bound ([#873](https://github.com/dataquail/chernabog/issues/873)) ([84ea0b2](https://github.com/dataquail/chernabog/commit/84ea0b29162b773821148ea5f58168fea54162ec))
* **recipes:** the implement organism parks on an adopted draft ([#876](https://github.com/dataquail/chernabog/issues/876)) ([4f08e74](https://github.com/dataquail/chernabog/commit/4f08e741ec36503b2e1209c62a1b28368a9f7ef8))
* **recipes:** the organisms are the recipes @chernabog/recipes ships ([#879](https://github.com/dataquail/chernabog/issues/879)) ([9f3c1ea](https://github.com/dataquail/chernabog/commit/9f3c1ea5310ae463df39368a52ec82e8f5177490))
* **recipes:** the plan organism parks on a person's answer to its plan ([#875](https://github.com/dataquail/chernabog/issues/875)) ([e5c5c5b](https://github.com/dataquail/chernabog/commit/e5c5c5b6cb70205d1cca92755c1b926844c577c5))
* **recipes:** the post-merge organism parks on push CI on its merge commit ([#874](https://github.com/dataquail/chernabog/issues/874)) ([69ec703](https://github.com/dataquail/chernabog/commit/69ec7038e561c728d9d0a61a219cd04a1e3b36ca))
* **recipes:** the re-review organism re-checks its own review and lands through pr.landing ([#857](https://github.com/dataquail/chernabog/issues/857)) ([b92ce86](https://github.com/dataquail/chernabog/commit/b92ce8613224480b9111572faa8544e3da372134))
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

## [0.20.3](https://github.com/dataquail/chernabog/compare/v0.20.2...v0.20.3) (2026-12-04)


### Bug Fixes

* **ci:** a plan job with apps: holds its progress writes for the run job ([#809](https://github.com/dataquail/chernabog/issues/809)) ([#810](https://github.com/dataquail/chernabog/issues/810)) ([16cf7ce](https://github.com/dataquail/chernabog/commit/16cf7ceb9dd672a81e6bb06c167dd14e8d8b4106))

## [0.20.2](https://github.com/dataquail/chernabog/compare/v0.20.1...v0.20.2) (2026-12-04)


### Bug Fixes

* **ci:** a job opens its own session API, so its claude can run under tmux ([#796](https://github.com/dataquail/chernabog/issues/796)) ([#807](https://github.com/dataquail/chernabog/issues/807)) ([d8d9103](https://github.com/dataquail/chernabog/commit/d8d9103ad7490c7568503817cf0f2fbce2f3dac0))

## [0.20.1](https://github.com/dataquail/chernabog/compare/v0.20.0...v0.20.1) (2026-12-04)


### Bug Fixes

* **runs:** never assign an App persona, which GitHub refuses ([#804](https://github.com/dataquail/chernabog/issues/804)) ([61d3f35](https://github.com/dataquail/chernabog/commit/61d3f351a2ef8168ee723d19339de8dcb3f23d8d))

## [0.20.0](https://github.com/dataquail/chernabog/compare/v0.19.1...v0.20.0) (2026-12-04)


### Features

* **core:** the GitHub port makes and moves check runs, and says which App made a check ([#790](https://github.com/dataquail/chernabog/issues/790)) ([#797](https://github.com/dataquail/chernabog/issues/797)) ([1cbc530](https://github.com/dataquail/chernabog/commit/1cbc530cc0fe02b74cb738f5ccbdd585f830e627))
* **doctor:** check the GitHub Apps' setup ([#795](https://github.com/dataquail/chernabog/issues/795)) ([#803](https://github.com/dataquail/chernabog/issues/803)) ([970c2bd](https://github.com/dataquail/chernabog/commit/970c2bd761c6e991a12d01564b62ac395b6d5786))
* **recipes:** the author lands what the reviewer App approved ([#794](https://github.com/dataquail/chernabog/issues/794)) ([#802](https://github.com/dataquail/chernabog/issues/802)) ([78dd12d](https://github.com/dataquail/chernabog/commit/78dd12dce4ba624d9cf7079372bd6fad960ac0cf))
* **sdk:** an App persona's own events don't wake it, and a pull request's label does ([#791](https://github.com/dataquail/chernabog/issues/791)) ([#798](https://github.com/dataquail/chernabog/issues/798)) ([e8f466b](https://github.com/dataquail/chernabog/commit/e8f466ba2424826111617c0062019df10fad746b))
* **sdk:** the reviewer App re-reviews a new head, and its label asks for a review from scratch ([#801](https://github.com/dataquail/chernabog/issues/801)) ([00b355a](https://github.com/dataquail/chernabog/commit/00b355ac705b2813f664bc5ffb43426e48a45140))
* **sdk:** the reviewer App reviews by its check, found by CI and its label ([#792](https://github.com/dataquail/chernabog/issues/792)) ([#800](https://github.com/dataquail/chernabog/issues/800)) ([85a94ba](https://github.com/dataquail/chernabog/commit/85a94bae34ac9fc88c141865b16cc7ea68021d48))


### Bug Fixes

* **accounts:** set-token takes the token out of setup-token's screen and refuses what a session can't send ([#786](https://github.com/dataquail/chernabog/issues/786)) ([1183f3d](https://github.com/dataquail/chernabog/commit/1183f3dd5e2ee71a9b07c0772ddd10b78615a9b0)), closes [#777](https://github.com/dataquail/chernabog/issues/777)
* **recipes:** an epic reads its layers again when the review flow merged one it was landing ([#784](https://github.com/dataquail/chernabog/issues/784)) ([178a465](https://github.com/dataquail/chernabog/commit/178a4656b7f6841337bff12d2f9a1a1a0e849cda))
* **recipes:** recipes add --import moves the package of an already imported flow to dependencies ([#779](https://github.com/dataquail/chernabog/issues/779)) ([e051e1b](https://github.com/dataquail/chernabog/commit/e051e1bfa68cfdfd20affcb80f8c1a2328f2a754))
* **runs:** a run's own released claim is no takeover, and a lost run lets go of its claims ([#783](https://github.com/dataquail/chernabog/issues/783)) ([1e08288](https://github.com/dataquail/chernabog/commit/1e08288c538ffb415242b5a0ea375620c12cd5d3))
* **sdk:** merge an approved auto:ship pull request once its pending checks pass ([#785](https://github.com/dataquail/chernabog/issues/785)) ([d383aca](https://github.com/dataquail/chernabog/commit/d383acae83d8cccf607a5947579f5342f5c57ea4)), closes [#759](https://github.com/dataquail/chernabog/issues/759)
* **usage:** gate a token account on the usage an interactive session reports ([#789](https://github.com/dataquail/chernabog/issues/789)) ([0f9ab3a](https://github.com/dataquail/chernabog/commit/0f9ab3a10888d3675537fa8ed7b9073675a5d364))

## [0.19.1](https://github.com/dataquail/chernabog/compare/v0.19.0...v0.19.1) (2026-11-29)


### Bug Fixes

* **sandbox:** a sandboxed session's hooks are curl commands, which Claude Code doesn't refuse ([#775](https://github.com/dataquail/chernabog/issues/775)) ([46bb1f0](https://github.com/dataquail/chernabog/commit/46bb1f0f3b8f5377aec416304e4fbfad656e06d2)), closes [#774](https://github.com/dataquail/chernabog/issues/774)

## [0.19.0](https://github.com/dataquail/chernabog/compare/v0.18.0...v0.19.0) (2026-11-29)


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

* **ci:** a plan job reserves the items it starts, so two plans for one step start one run job ([#520](https://github.com/dataquail/chernabog/issues/520)) ([32d0e79](https://github.com/dataquail/chernabog/commit/32d0e79a75f5c58f9866e7edc495cc440826f4ec))
* **ci:** CI acts as the repo's GitHub Apps when config names them ([#534](https://github.com/dataquail/chernabog/issues/534)) ([9d867a4](https://github.com/dataquail/chernabog/commit/9d867a425a4e412f25e49d55145cd9d2138f4598))
* **cli:** chernabog progress backfill writes a record for every open item with none (ADR 21) ([#544](https://github.com/dataquail/chernabog/issues/544)) ([c7bebe6](https://github.com/dataquail/chernabog/commit/c7bebe684a5a388fcfe5d36c39642978d8a9aea2))
* **config:** a repo names its GitHub Apps, which flows act as and a pool names as app:reviewer ([#531](https://github.com/dataquail/chernabog/issues/531)) ([35b5275](https://github.com/dataquail/chernabog/commit/35b5275f6ac7a8f095235f4a614c8d1076eb52bc))
* **core:** a phase record says when it was written and carries data for the next run ([#529](https://github.com/dataquail/chernabog/issues/529)) ([0631dda](https://github.com/dataquail/chernabog/commit/0631ddaaa7527874433f079cbccd94fe93684889))
* **core:** one persona set, from the repo's committed config ([#551](https://github.com/dataquail/chernabog/issues/551)) ([428d916](https://github.com/dataquail/chernabog/commit/428d91654598db220c4997f35858f82ca73511ea))
* **core:** Progress.advance compares and sets on the version the writer read ([#554](https://github.com/dataquail/chernabog/issues/554)) ([9924472](https://github.com/dataquail/chernabog/commit/9924472c2e04a3db791f8682e0601e3ba9ebdfbc))
* **core:** the ledger stores blobs written in the same commit as the record that names them ([#597](https://github.com/dataquail/chernabog/issues/597)) ([695950c](https://github.com/dataquail/chernabog/commit/695950cc50beac3dcbfda4a347e1e8dfd1d2a6d6))
* **daemon:** a run that parks ends there, on a daemon as in a CI job ([#535](https://github.com/dataquail/chernabog/issues/535)) ([dec3378](https://github.com/dataquail/chernabog/commit/dec33787c599b7c0c2d710fbd6df5259657091ff))
* **github:** an App persona's token reaches only the repos it runs ([#522](https://github.com/dataquail/chernabog/issues/522)) ([393ba86](https://github.com/dataquail/chernabog/commit/393ba86c527e51e2094ef85df18e1e2655a1b9ce))
* **runs:** a hub that starts reaps the spokes of the hub before it, and ends their runs as that hub meant or as interrupted ([#664](https://github.com/dataquail/chernabog/issues/664)) ([#690](https://github.com/dataquail/chernabog/issues/690)) ([896ae0b](https://github.com/dataquail/chernabog/commit/896ae0b6865d0048374bf90dba718268d2eab803))
* **runs:** a run that parks ends its spoke, and the signal it waits on starts a new spoke from its phase ([#660](https://github.com/dataquail/chernabog/issues/660)) ([#686](https://github.com/dataquail/chernabog/issues/686)) ([4485c78](https://github.com/dataquail/chernabog/commit/4485c78da1c11961602c355f5b46a616874e8036))
* **runs:** a run's journal is a file of its own, created with the run and deleted when it ends ([#678](https://github.com/dataquail/chernabog/issues/678)) ([1b7e92a](https://github.com/dataquail/chernabog/commit/1b7e92a3aea1388d0632e4cac97a31b0f3d20b46))
* **runs:** an agent session asks chernabog for open-pr --draft through the session API, which allows nothing else ([#735](https://github.com/dataquail/chernabog/issues/735)) ([8f0a169](https://github.com/dataquail/chernabog/commit/8f0a169e17f40638da15da86f0c6fc3972dc56a8))
* **runs:** cancel ends a run's spoke, and answers once it has exited and its journal is gone ([#688](https://github.com/dataquail/chernabog/issues/688)) ([9d3efa8](https://github.com/dataquail/chernabog/commit/9d3efa8df1b5f80ad0f33a7a90bb2141eb2af38e))
* **runs:** chernabog ci run runs a hub's recorded run on a machine, as a spoke, in the machine's home and a journal of its own ([#684](https://github.com/dataquail/chernabog/issues/684)) ([b3deb4a](https://github.com/dataquail/chernabog/commit/b3deb4a4246ba8561d9a9c6fb890adf9c5ac4bad))
* **runs:** Claude's hooks and its answer go through the hub's session API for every session, and the file-based hooks are gone ([#736](https://github.com/dataquail/chernabog/issues/736)) ([0724a01](https://github.com/dataquail/chernabog/commit/0724a012122735e188fb3e8f6ad8ba9a0d07ad51))
* **runs:** spokes report their runs in their journals, and the hub tails them into state.db, so status and /events show a spoke's steps ([#661](https://github.com/dataquail/chernabog/issues/661)) ([#687](https://github.com/dataquail/chernabog/issues/687)) ([18b7af2](https://github.com/dataquail/chernabog/commit/18b7af2b562581fa00df70936a8bd9d9b09008c2))
* **runs:** the daemon runs each flow's run in a spoke of its own, and ends it from what the spoke reported ([#659](https://github.com/dataquail/chernabog/issues/659)) ([#685](https://github.com/dataquail/chernabog/issues/685)) ([2e1bd38](https://github.com/dataquail/chernabog/commit/2e1bd38eef537b4a58cfceb1c0916b987aa01e36))
* **runs:** the daemon runs no flow itself, and the foreground run, rehearse and ci run fold their own journal ([#696](https://github.com/dataquail/chernabog/issues/696)) ([8f35a08](https://github.com/dataquail/chernabog/commit/8f35a08546ca0ac495dd1f191cef66c72e0b7670))
* **runs:** the hub bounds each spoke's telemetry, run log, phase time, idle time and memory, and ends one past a bound ([#689](https://github.com/dataquail/chernabog/issues/689)) ([018c882](https://github.com/dataquail/chernabog/commit/018c88253852240941215e3a9b68d491b248e6b1))
* **runs:** the hub opens a session API whose routes reach one session's stop, question and answer with that session's token alone ([#731](https://github.com/dataquail/chernabog/issues/731)) ([d7afad8](https://github.com/dataquail/chernabog/commit/d7afad8717dec3ef4654a41400252f8148f9e319))
* **sandbox:** __launch runs the agent in a Docker or Podman container ([#742](https://github.com/dataquail/chernabog/issues/742)) ([9842332](https://github.com/dataquail/chernabog/commit/98423320aa0b63dc72938a10e22da735b9832bd8))
* **sandbox:** a per-repo sandbox setting, none, docker or podman, carried in the launch spec ([#733](https://github.com/dataquail/chernabog/issues/733)) ([aff22d9](https://github.com/dataquail/chernabog/commit/aff22d9ea7c6f4d83b06dbae3e0f11a661614b1d))
* **sandbox:** a sandboxed repo's install and local gate run in a container from its image ([#757](https://github.com/dataquail/chernabog/issues/757)) ([7512794](https://github.com/dataquail/chernabog/commit/75127943a18efcc3cd7e463d99afc1bf9c76ae95))
* **sandbox:** a sandboxed session signs in with its account's Claude token and its persona's GH_TOKEN, and nothing else ([#751](https://github.com/dataquail/chernabog/issues/751)) ([642626b](https://github.com/dataquail/chernabog/commit/642626b21f191ecb0aa51d11e2eefcf2fa0c88c9))
* **sandbox:** build and cache each repo's sandbox image, rebuilt when its Dockerfile changes ([#755](https://github.com/dataquail/chernabog/issues/755)) ([1c1f73a](https://github.com/dataquail/chernabog/commit/1c1f73aefa6a8277a0444a2aeb5372a0eee29687)), closes [#719](https://github.com/dataquail/chernabog/issues/719)
* **sandbox:** cancel and the daemon's sweep remove a run's containers by its label ([#743](https://github.com/dataquail/chernabog/issues/743)) ([2c10641](https://github.com/dataquail/chernabog/commit/2c10641fbb0c61725c9b82e740266bd2bb1c5eec))
* **sandbox:** chernabog sandbox init writes a template Dockerfile into .chernabog/sandbox/ ([#753](https://github.com/dataquail/chernabog/issues/753)) ([1518883](https://github.com/dataquail/chernabog/commit/15188838558d0472cfca29b04038b82fc886df04))
* **sandbox:** Codex sessions run in the repo's container, signed in with the account's ChatGPT login through the env ([#752](https://github.com/dataquail/chernabog/issues/752)) ([b29b408](https://github.com/dataquail/chernabog/commit/b29b4088e7ecddec3c6c5b313c31629231e62e57))
* **sandbox:** doctor checks a repo's sandbox: the runtime, its VM on macOS, the image, the session API from a container and the Claude token ([#756](https://github.com/dataquail/chernabog/issues/756)) ([0972b2c](https://github.com/dataquail/chernabog/commit/0972b2c5042c6303f1ad1adb6855bce0b6d43f28))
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
* **telemetry:** cap today's telemetry for the hub and CLI processes ([#705](https://github.com/dataquail/chernabog/issues/705)) ([afe8e52](https://github.com/dataquail/chernabog/commit/afe8e52a59a31fc5cafc3bc30e4c152a4346e1f3)), closes [#701](https://github.com/dataquail/chernabog/issues/701)


### Bug Fixes

* **claims:** keep a reader from moving a claim back over a takeover ([#706](https://github.com/dataquail/chernabog/issues/706)) ([d733c4e](https://github.com/dataquail/chernabog/commit/d733c4e92392a2eaf0911f48f392c50c91d44f8c)), closes [#703](https://github.com/dataquail/chernabog/issues/703)
* **claims:** read a renewal that races the run's own release as released, not lost ([#739](https://github.com/dataquail/chernabog/issues/739)) ([6be5304](https://github.com/dataquail/chernabog/commit/6be530426a83e1a194d40c0243bb0119ec95514f)), closes [#732](https://github.com/dataquail/chernabog/issues/732)
* **core:** a lane's wake no longer restarts the steps running on its other lanes ([#673](https://github.com/dataquail/chernabog/issues/673)) ([b83367a](https://github.com/dataquail/chernabog/commit/b83367ac16cc63d65482ebfbf79e607876ef5386)), closes [#615](https://github.com/dataquail/chernabog/issues/615)
* **core:** start a step at once, so a sleeping sibling lane can't suspend the run first ([#708](https://github.com/dataquail/chernabog/issues/708)) ([c2fd4a4](https://github.com/dataquail/chernabog/commit/c2fd4a40503efb895fe00e6fae4334862711749d)), closes [#675](https://github.com/dataquail/chernabog/issues/675)
* **daemon:** the session API binds a container bridge that is down when the hub starts ([#763](https://github.com/dataquail/chernabog/issues/763)) ([5f4d75c](https://github.com/dataquail/chernabog/commit/5f4d75c75f64ec0c48a0d1923d6aee3d3ffc3885))
* one phase thread that isn't a record holds only its own item ([#572](https://github.com/dataquail/chernabog/issues/572)) ([11b07c8](https://github.com/dataquail/chernabog/commit/11b07c8ae3d223772e250a20c5075d523cd7b8c9))
* **runs:** a bound's ending that fails backs off, and a rogue-run rehearsal shows one hub end every rogue spoke within its bound while ordinary runs finish ([#666](https://github.com/dataquail/chernabog/issues/666)) ([#697](https://github.com/dataquail/chernabog/issues/697)) ([65d34e8](https://github.com/dataquail/chernabog/commit/65d34e8fa26779fd2332e2c4ecbced2d5b69dbb7))
* **runs:** a park lets go of every claim ref its run holds, not only its item's ([#738](https://github.com/dataquail/chernabog/issues/738)) ([51a03e0](https://github.com/dataquail/chernabog/commit/51a03e09de11faab6b15d5e0e06cab0f16b56074)), closes [#709](https://github.com/dataquail/chernabog/issues/709)
* **runs:** a spoke killed from outside repeats its phase until a crash loop is stopped, and no child of a stopped spoke outlives it ([#667](https://github.com/dataquail/chernabog/issues/667)) ([#699](https://github.com/dataquail/chernabog/issues/699)) ([2fa80e5](https://github.com/dataquail/chernabog/commit/2fa80e5d6b05659e63f6d8a6d550521ccca7e98b))
* **runs:** close a run's sessions before removing its worktrees ([#741](https://github.com/dataquail/chernabog/issues/741)) ([64f1d30](https://github.com/dataquail/chernabog/commit/64f1d30558128087e8da25576f150cd587ac590d)), closes [#737](https://github.com/dataquail/chernabog/issues/737)
* **runs:** the orca launcher waits for Orca to find a new worktree ([#601](https://github.com/dataquail/chernabog/issues/601)) ([bc721bd](https://github.com/dataquail/chernabog/commit/bc721bd379f2b3d71e519c4fa90e1d0c684c018b))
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
* **test:** no test or ci run writes the person's global git config ([#648](https://github.com/dataquail/chernabog/issues/648)) ([43bb9f4](https://github.com/dataquail/chernabog/commit/43bb9f49838540d0dd3ecd6d51bfc4bdddb9fac6))
* **test:** runUntil waits for its run, not a count of polls ([#683](https://github.com/dataquail/chernabog/issues/683)) ([8c82336](https://github.com/dataquail/chernabog/commit/8c82336d128613197822989577fd81c02ed745c1))

## [0.18.0](https://github.com/dataquail/chernabog/compare/v0.17.1...v0.18.0) (2026-11-16)


### Features

* **recipes:** address-review ends a CI job on its fix's pending CI and resumes from the record ([#516](https://github.com/dataquail/chernabog/issues/516)) ([0977189](https://github.com/dataquail/chernabog/commit/097718933d92706cb1f8b6b541c0750722a89dcd))
* **recipes:** implement ends a CI job on pending CI and resumes from the issue's record ([#515](https://github.com/dataquail/chernabog/issues/515)) ([0f21f25](https://github.com/dataquail/chernabog/commit/0f21f254bb78b425640c8f5abad4b988a7ef4980))
* **sdk:** a CI job's wait for CI parks on a record instead of polling ([#514](https://github.com/dataquail/chernabog/issues/514)) ([c9b1003](https://github.com/dataquail/chernabog/commit/c9b10037ec4402f4650858bfbd9d773a867965f4))

## [0.17.1](https://github.com/dataquail/chernabog/compare/v0.17.0...v0.17.1) (2026-11-16)


### Bug Fixes

* **doctor:** Claude must trust the checkout itself, not a folder above it ([#485](https://github.com/dataquail/chernabog/issues/485)) ([7abf527](https://github.com/dataquail/chernabog/commit/7abf527d8a335d2483c91ab8036e2b1340e09969))

## [0.17.0](https://github.com/dataquail/chernabog/compare/v0.16.3...v0.17.0) (2026-11-12)


### Features

* **ci:** chernabog ci apps makes a repo's GitHub Apps from manifests ([#482](https://github.com/dataquail/chernabog/issues/482)) ([c73e905](https://github.com/dataquail/chernabog/commit/c73e905427ebec4e82e0aa26b4df02e92fbf8298))
* **ci:** the plan job's summary shows a phase announcement's payload ([#484](https://github.com/dataquail/chernabog/issues/484)) ([df10121](https://github.com/dataquail/chernabog/commit/df10121e49732e77a1333d6485f283f1b8be0077))
* **github:** a persona's token can come from a variable or a GitHub App ([#479](https://github.com/dataquail/chernabog/issues/479)) ([886fb3b](https://github.com/dataquail/chernabog/commit/886fb3b4190a72863204e9505b0abb71ab9a1e91))

## [0.16.3](https://github.com/dataquail/chernabog/compare/v0.16.2...v0.16.3) (2026-11-10)


### Bug Fixes

* **ci:** a run job's git pushes with the job's token and commits as its login ([#475](https://github.com/dataquail/chernabog/issues/475)) ([18fd52a](https://github.com/dataquail/chernabog/commit/18fd52a7ecf0e7bbc46f5e82bbc50abeab816682))

## [0.16.2](https://github.com/dataquail/chernabog/compare/v0.16.1...v0.16.2) (2026-11-10)


### Bug Fixes

* **ci:** a runner's account launches without the usage gate, which a token can't read ([#473](https://github.com/dataquail/chernabog/issues/473)) ([5e9d3ad](https://github.com/dataquail/chernabog/commit/5e9d3addc9c8ef2c257830eac04e9544731a5163))

## [0.16.1](https://github.com/dataquail/chernabog/compare/v0.16.0...v0.16.1) (2026-11-10)


### Bug Fixes

* **ci:** the action installs claude for the plan step, whose usage gate runs claude auth status ([#471](https://github.com/dataquail/chernabog/issues/471)) ([6e2db73](https://github.com/dataquail/chernabog/commit/6e2db73a2bf34f77971ad367c7eb6944ac221972))

## [0.16.0](https://github.com/dataquail/chernabog/compare/v0.15.0...v0.16.0) (2026-11-10)


### Features

* **cli:** chernabog ci plan, the plan job that starts a repo's flows on GitHub Actions ([#467](https://github.com/dataquail/chernabog/issues/467)) ([0cab031](https://github.com/dataquail/chernabog/commit/0cab0310ed7cafaff5a28ba38f56927eb43b3636))
* **cli:** chernabog ci run, one item on one runner, ending at a phase boundary ([#468](https://github.com/dataquail/chernabog/issues/468)) ([6ff9cbe](https://github.com/dataquail/chernabog/commit/6ff9cbe8a90a9e34416f61fe7b9adfb86086c1bf))
* **cli:** chernabog init writes the GitHub Actions workflow for a repo's CI flows, run through a published action ([#469](https://github.com/dataquail/chernabog/issues/469)) ([76183ee](https://github.com/dataquail/chernabog/commit/76183ee91e838c2fa0bb01ac155dc2973fea0bc6))
* **core:** a Progress port for an item's phase, with a fake and the contract every adapter passes ([#450](https://github.com/dataquail/chernabog/issues/450)) ([6dfbe96](https://github.com/dataquail/chernabog/commit/6dfbe9625b62a41853646918b3962eee19b1ac65))
* **runs:** announce each phase advance with repository_dispatch ([#464](https://github.com/dataquail/chernabog/issues/464)) ([53c94b1](https://github.com/dataquail/chernabog/commit/53c94b1c409259597a27a5d3ace70657848f34ba))
* **runs:** record an item's phase on protected branches, with doctor's ruleset check ([#453](https://github.com/dataquail/chernabog/issues/453)) ([ff56487](https://github.com/dataquail/chernabog/commit/ff564870e6ffef5ba0bb4b0ca2ef8795388d707b))
* **sdk:** declare the phases each source reads and block records, and check the gaps across flows ([#452](https://github.com/dataquail/chernabog/issues/452)) ([2acdc71](https://github.com/dataquail/chernabog/commit/2acdc717f96c0a96b2de1db71d083dbda77534bb))
* **sdk:** flows declare the GitHub events that wake them, and a workflow's on: block is built from them ([#466](https://github.com/dataquail/chernabog/issues/466)) ([04948af](https://github.com/dataquail/chernabog/commit/04948af6f4cfb91edf78ac10166612c42de730c0))
* **sdk:** run the review loop on recorded phases ([#454](https://github.com/dataquail/chernabog/issues/454)) ([561f1d5](https://github.com/dataquail/chernabog/commit/561f1d5324fc50519473a84398c80cf9b90d677d))

## [0.15.0](https://github.com/dataquail/chernabog/compare/v0.14.0...v0.15.0) (2026-11-09)


### Features

* **dashboard:** show a run's token usage and compute time ([#443](https://github.com/dataquail/chernabog/issues/443)) ([e4dfaec](https://github.com/dataquail/chernabog/commit/e4dfaecc535541472a0db75e9bcb259f8e4dea4d))
* **runs:** read a run's token usage and its compute time, the union of its steps ([#442](https://github.com/dataquail/chernabog/issues/442)) ([4a896bb](https://github.com/dataquail/chernabog/commit/4a896bb352f1caf3f23edc2b20451e67e2e12f1d))


### Bug Fixes

* **sdk:** claim a task on what its layer below merged into, once that one has ([#440](https://github.com/dataquail/chernabog/issues/440)) ([9bbaf27](https://github.com/dataquail/chernabog/commit/9bbaf278b0731dba96962a1538ad099cc6df3bc2))

## [0.14.0](https://github.com/dataquail/chernabog/compare/v0.13.0...v0.14.0) (2026-11-08)


### Features

* **dashboard:** draw a flow's plan on the flows page ([#435](https://github.com/dataquail/chernabog/issues/435)) ([2ee978c](https://github.com/dataquail/chernabog/commit/2ee978c96eb3cf30b6ab9af14d4a9b896a526d9b))
* **dashboard:** draw a run on its plan, replacing the history graph, with a page per node ([#437](https://github.com/dataquail/chernabog/issues/437)) ([0f70298](https://github.com/dataquail/chernabog/commit/0f70298a094a6b9a909f355c2dbd307b6a811ea4))
* **doctor:** warn when a flow file is out of date with its document ([#386](https://github.com/dataquail/chernabog/issues/386)) ([4180389](https://github.com/dataquail/chernabog/commit/4180389c48245b68ef4a75c473afd116a7b182fc))
* **recipes:** compile flow documents with `chernabog recipes compile` ([#368](https://github.com/dataquail/chernabog/issues/368)) ([ba59ac1](https://github.com/dataquail/chernabog/commit/ba59ac135dc48c612f3b8b500e2929f210054ff3))
* **recipes:** flow documents run a team's own stage from .chernabog/stages/ ([#389](https://github.com/dataquail/chernabog/issues/389)) ([93d557c](https://github.com/dataquail/chernabog/commit/93d557ca8ee572b67e057be9e6f6d00ef4168f01))
* **recipes:** order rules for flow documents, and `chernabog recipes blocks` ([#369](https://github.com/dataquail/chernabog/issues/369)) ([81e3915](https://github.com/dataquail/chernabog/commit/81e39155d0c40031982fd8c13eb9757fa8bdf28b))
* **runs:** put a run's history on its plan, in one model the dashboard and TUI share ([#433](https://github.com/dataquail/chernabog/issues/433)) ([1f6eb6a](https://github.com/dataquail/chernabog/commit/1f6eb6a533e9aced184437463ff8521c55759030))
* **runs:** read what a Claude session spent from its transcripts, deduped, subagents included ([#421](https://github.com/dataquail/chernabog/issues/421)) ([b8823d9](https://github.com/dataquail/chernabog/commit/b8823d902364b66723c5c6160d8838feb526a95b))
* **runs:** record each agent call's token usage per model, behind an optional adapter method ([#418](https://github.com/dataquail/chernabog/issues/418)) ([66ee18a](https://github.com/dataquail/chernabog/commit/66ee18a427454d2104ecf4b1bc5eddccfa54ee08))
* **runs:** record where in its plan each step of a run ran, its branches and its ends ([#432](https://github.com/dataquail/chernabog/issues/432)) ([15a60fa](https://github.com/dataquail/chernabog/commit/15a60fa642c1a23bf6826734265545466375a263))
* **runs:** report what each Codex call spends, from its thread's session file ([#419](https://github.com/dataquail/chernabog/issues/419)) ([cc33844](https://github.com/dataquail/chernabog/commit/cc33844525cac6a974e8136cc55b7f402b63508a))
* **runs:** the OpenCode adapter reports the tokens each call spends ([#420](https://github.com/dataquail/chernabog/issues/420)) ([6d7a5b2](https://github.com/dataquail/chernabog/commit/6d7a5b2e8132b5df608a62bcba163624c4217f07))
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
* **tui:** draw a run on its plan as a vertical tree, with each node's log ([#436](https://github.com/dataquail/chernabog/issues/436)) ([a58c036](https://github.com/dataquail/chernabog/commit/a58c036c316149832a1cb83809e32b05a6bee692))
* **tui:** show each run's path through its plan as a strip on its row ([#434](https://github.com/dataquail/chernabog/issues/434)) ([6156dfc](https://github.com/dataquail/chernabog/commit/6156dfc6fa2e0ddfd8cfc29c10c844405c9c970a))


### Bug Fixes

* **daemon:** look at state files without waiting for a file event ([#372](https://github.com/dataquail/chernabog/issues/372)) ([55d27e3](https://github.com/dataquail/chernabog/commit/55d27e37f8937831970d40b64243e1a6287f3502))
* **recipes:** support @chernabog/sdk 0.11 ([#438](https://github.com/dataquail/chernabog/issues/438)) ([d2e58f1](https://github.com/dataquail/chernabog/commit/d2e58f129bdf1f9a4a649944b358905fdc6bdd50))
* **rehearsals:** clean up the issues and claim refs a rehearsal's run made ([#414](https://github.com/dataquail/chernabog/issues/414)) ([747276a](https://github.com/dataquail/chernabog/commit/747276a1c7e1838625865b8c2ee6cf52eccb4334))
* **rehearsals:** let rehearse run post-merge on the pull request it seeded ([#397](https://github.com/dataquail/chernabog/issues/397)) ([646dd0c](https://github.com/dataquail/chernabog/commit/646dd0cb4f05af22adc006fe51945222ab4b5d2e))
* **sdk:** order check carries open work across rounds, and walks each state once ([#388](https://github.com/dataquail/chernabog/issues/388)) ([58c5e17](https://github.com/dataquail/chernabog/commit/58c5e17f89fa2e0a04828e3d98670e6b78ab2400))
* **sdk:** refuse a block or source name defined twice in the catalogue ([#387](https://github.com/dataquail/chernabog/issues/387)) ([bb490a5](https://github.com/dataquail/chernabog/commit/bb490a5b731768b958968291f9340adcfc9159fb)), closes [#374](https://github.com/dataquail/chernabog/issues/374)
* **sdk:** say what fresh agents couldn't act on when writing a flow document ([#396](https://github.com/dataquail/chernabog/issues/396)) ([02c71a6](https://github.com/dataquail/chernabog/commit/02c71a68aaf16a40e2c9c1d479d0d6955d5841bc))

## [0.13.0](https://github.com/dataquail/chernabog/compare/v0.12.0...v0.13.0) (2026-11-04)


### Features

* **dashboard:** a run's steps as a graph, a page per step, and Item and Subjects ([#352](https://github.com/dataquail/chernabog/issues/352)) ([028e2eb](https://github.com/dataquail/chernabog/commit/028e2eb6f370c389dac45310285d4cbd34d4f19e))
* **dashboard:** bun run dev:dashboard serves the page with hot reload ([#349](https://github.com/dataquail/chernabog/issues/349)) ([59f0d7a](https://github.com/dataquail/chernabog/commit/59f0d7aed1fcaf961748e78d348f1af3eec9bdc3))
* **dashboard:** the overview in tabs, a Flows tab, and attention folded ([#350](https://github.com/dataquail/chernabog/issues/350)) ([92968aa](https://github.com/dataquail/chernabog/commit/92968aa1d734ac25b809e8ba8fb67d4fb4c38c76))
* **markers:** a marker can declare how to renew it, and the daemon renews every held marker that does ([#356](https://github.com/dataquail/chernabog/issues/356)) ([06d8996](https://github.com/dataquail/chernabog/commit/06d8996adde311d5435ce7193a9f457c65437352))
* **runs:** steps' ends and outcomes, a flow's lanes, and run log lines tagged with their step ([#351](https://github.com/dataquail/chernabog/issues/351)) ([871584c](https://github.com/dataquail/chernabog/commit/871584c555c2674a5c7b5afe2c82795516a032ef))


### Bug Fixes

* **recipes:** an epic task whose layer below merges as its pull request opens goes onto the branch that layer merged into ([#345](https://github.com/dataquail/chernabog/issues/345)) ([81db861](https://github.com/dataquail/chernabog/commit/81db861597a67f2b7d2887624bedcf1dbadc3866))
* **recipes:** resolve-conflicts records a squash-merged layer below before merging its base ([#347](https://github.com/dataquail/chernabog/issues/347)) ([94b5d7d](https://github.com/dataquail/chernabog/commit/94b5d7d2793797442d2fa46f792d71e449600101))
* **release:** stop pinning @chernabog/core to 1.0.0 ([#357](https://github.com/dataquail/chernabog/issues/357)) ([5fba49f](https://github.com/dataquail/chernabog/commit/5fba49f3a78d627662b4c9a014a51a3f47652298))

## [0.12.0](https://github.com/dataquail/chernabog/compare/v0.11.1...v0.12.0) (2026-11-01)


### Features

* a post-merge recipe watches CI on a merged pull request's merge commit, and files a follow-up issue when it's red ([#196](https://github.com/dataquail/chernabog/issues/196)) ([9ff6f8a](https://github.com/dataquail/chernabog/commit/9ff6f8a16a548dec50f4d190b3314df187f24738))
* **cli:** every command writes its spans and logs to telemetry/ in the chernabog home ([#315](https://github.com/dataquail/chernabog/issues/315)) ([6b25f40](https://github.com/dataquail/chernabog/commit/6b25f401fa58d94403e59ad46b3a9a8fca817e66))
* **cli:** state-changing commands dispatch through the daemon, so their events reach its bus ([#334](https://github.com/dataquail/chernabog/issues/334)) ([006fb73](https://github.com/dataquail/chernabog/commit/006fb7372a97554d69a67ae2bdf6c2d3e215166b))
* **daemon:** /events streams a snapshot, then every event, over SSE ([#333](https://github.com/dataquail/chernabog/issues/333)) ([0ab80ab](https://github.com/dataquail/chernabog/commit/0ab80ab1f88bde673bc8ee0c3766fb90861f346c))
* **daemon:** a daily sweep keeps telemetry to 30 days and 500 MB ([#316](https://github.com/dataquail/chernabog/issues/316)) ([73ac86c](https://github.com/dataquail/chernabog/commit/73ac86c2b2d128148472c189984f5ea71e8fabb2))
* **daemon:** chernabog ui opens a 127.0.0.1 listener for the dashboard, behind a token ([#336](https://github.com/dataquail/chernabog/issues/336)) ([d82e0e7](https://github.com/dataquail/chernabog/commit/d82e0e7bca4a5244d2d88c23a22ef4e584e5b16d))
* **daemon:** rotate daemon.log daily, keep 30 days, and send the service's output to daemon.out.log ([#317](https://github.com/dataquail/chernabog/issues/317)) ([4f030c0](https://github.com/dataquail/chernabog/commit/4f030c0e7a59edf276298dead155d200c9bb606a))
* **dashboard:** a run's detail, with its history and a live log ([#342](https://github.com/dataquail/chernabog/issues/342)) ([b93025c](https://github.com/dataquail/chernabog/commit/b93025cf3db43e10ab209382833026d0b67b7045))
* **dashboard:** packages/dashboard, a React page the daemon serves at / and the binary embeds ([#332](https://github.com/dataquail/chernabog/issues/332)) ([f374e75](https://github.com/dataquail/chernabog/commit/f374e756d24ebe34d70ca3565d542bc6868df9ce))
* **dashboard:** pause a repo and change a persona's settings from the browser ([#341](https://github.com/dataquail/chernabog/issues/341)) ([37f174c](https://github.com/dataquail/chernabog/commit/37f174cc5662aed3c97c63661227e6dfe0727b27))
* **dashboard:** the overview of repos, flows, runs and health ([#338](https://github.com/dataquail/chernabog/issues/338)) ([4c380db](https://github.com/dataquail/chernabog/commit/4c380dbc3e5d50a661735b8ae3d59e9e3f1442b5))
* **dashboard:** trigger, cancel and attach to runs from the browser ([#340](https://github.com/dataquail/chernabog/issues/340)) ([548fc53](https://github.com/dataquail/chernabog/commit/548fc536bbf63eb5d78fc72cfa306fb0d4a93b59))
* hold an approved merge while CI on the base branch is red, rather than handing the pull request to a person ([#292](https://github.com/dataquail/chernabog/issues/292)) ([0ec429b](https://github.com/dataquail/chernabog/commit/0ec429b4ababedae53b6ee0ba4a0546a0e0cfe8a))
* **platform:** a tracer and logger that append spans and logs to day-sharded JSONL files ([#314](https://github.com/dataquail/chernabog/issues/314)) ([0aab7ed](https://github.com/dataquail/chernabog/commit/0aab7edf0de052be2c511a50b692691a1ed682e7))
* **runs:** release an ended run's markers on RunFinished, and the daemon learns of every ending from it ([#303](https://github.com/dataquail/chernabog/issues/303)) ([b002c1e](https://github.com/dataquail/chernabog/commit/b002c1e9050dbce13da03b9066964c2cee207486))
* **runs:** run logs are deleted 30 days after their run finishes ([#318](https://github.com/dataquail/chernabog/issues/318)) ([71fa896](https://github.com/dataquail/chernabog/commit/71fa896bc6c04f1c83f05a7a0f6ae372baa41d32))
* **tui:** the live view follows /events instead of asking /status every second ([#335](https://github.com/dataquail/chernabog/issues/335)) ([3e5d440](https://github.com/dataquail/chernabog/commit/3e5d44056b8ab77fc5648d3122a286f82ecb7d1d))


### Bug Fixes

* **recipes:** a re-review requests changes only for a blocking finding, and fixes keep the pull request's description current ([#337](https://github.com/dataquail/chernabog/issues/337)) ([c545d57](https://github.com/dataquail/chernabog/commit/c545d571df549c91806f00882e66086f2c5b8e36))
* **recipes:** address-review and resolve-conflicts own the pull request they push to, so they never push to its branch at once ([#200](https://github.com/dataquail/chernabog/issues/200)) ([2ca2dc5](https://github.com/dataquail/chernabog/commit/2ca2dc5045c5f8d507489fdc9f2f563cde81da17))
* the pre-commit hook runs the fast checks, not the tests, so an agent's commit lands before it answers ([#199](https://github.com/dataquail/chernabog/issues/199)) ([e4b56a8](https://github.com/dataquail/chernabog/commit/e4b56a89d13f29e4e9765a632a4ecd52979c8d3f)), closes [#198](https://github.com/dataquail/chernabog/issues/198)

## [0.11.1](https://github.com/dataquail/chernabog/compare/v0.11.0...v0.11.1) (2026-10-30)


### Bug Fixes

* a GitHub 5xx is tried again for about 30 seconds, on the API and on a push, rather than ending the run or going to a person ([#260](https://github.com/dataquail/chernabog/issues/260)) ([6509a7e](https://github.com/dataquail/chernabog/commit/6509a7e4e36e7e3672363345856bb993b6eba815)), closes [#254](https://github.com/dataquail/chernabog/issues/254)
* **recipes:** a repo that checks its titles gets conventional commits, and CI fixes edit a failing title ([#247](https://github.com/dataquail/chernabog/issues/247)) ([6e7c51a](https://github.com/dataquail/chernabog/commit/6e7c51a9daf3aad93ea7dc3a66c8ddcf868ed7de))
* **recipes:** an epic task whose layer below merges mid-task opens on the branch that layer merged into ([#265](https://github.com/dataquail/chernabog/issues/265)) ([114033d](https://github.com/dataquail/chernabog/commit/114033db536953a9c8a399bc13e0ef31c2aa684b))
* three tests no longer race the runner, and cleanup survives a claim branch deleted under it ([#223](https://github.com/dataquail/chernabog/issues/223)) ([130da9b](https://github.com/dataquail/chernabog/commit/130da9b8f5b7002291c65101b3c10273158bdcbc))

## [0.11.0](https://github.com/dataquail/chernabog/compare/v0.10.0...v0.11.0) (2026-10-30)


### ⚠ BREAKING CHANGES

* @chernabog/core is the binary's contract with every repo's flows, and each repo runs the @chernabog/sdk it pins ([#167](https://github.com/dataquail/chernabog/issues/167))

### Features

* @chernabog/core is the binary's contract with every repo's flows, and each repo runs the @chernabog/sdk it pins ([#167](https://github.com/dataquail/chernabog/issues/167)) ([4c9db37](https://github.com/dataquail/chernabog/commit/4c9db376061ce357cd9ceddfd367aa94210bfa07))
* a notification about an issue or pull request checks its runs' stillValid within seconds ([#165](https://github.com/dataquail/chernabog/issues/165)) ([3b3e5ce](https://github.com/dataquail/chernabog/commit/3b3e5cea64f7d1cb4a9b1ce9882b6a94d4f15f3b))
* a run names the subjects it touched, instead of the engine recording its pull request ([#210](https://github.com/dataquail/chernabog/issues/210)) ([799e427](https://github.com/dataquail/chernabog/commit/799e427c7aac4edec0e6b833b1ebdbc30bad232a))
* a trigger can report an item as held, with a reason, and status shows it ([#183](https://github.com/dataquail/chernabog/issues/183)) ([ac588bf](https://github.com/dataquail/chernabog/commit/ac588bf6790ce91e96f937249ca207b8c1dfd5b8))
* CI is read as checks and statuses, the SDK decides the verdict, and cancel leaves labels to markers ([#217](https://github.com/dataquail/chernabog/issues/217)) ([caf8574](https://github.com/dataquail/chernabog/commit/caf85743f1fac8432f205baddfb26fe308a7e02c))
* CI state for a commit or a branch, and ciState counts every check when branch rules are refused ([#190](https://github.com/dataquail/chernabog/issues/190)) ([d288d93](https://github.com/dataquail/chernabog/commit/d288d93cd234e76e4f0d40ede3a3c9746dd2b50a))
* claims are leases: the daemon renews its runs' claims, an expired one can be taken over, and a run that lost its claim ends as lost ([#169](https://github.com/dataquail/chernabog/issues/169)) ([7d90433](https://github.com/dataquail/chernabog/commit/7d90433ba3db386135d7dbdefcb299ad030fa2bc))
* Epic.tasks works out which of an epic's tasks are ready, the base each stacks on, and why the rest wait ([#187](https://github.com/dataquail/chernabog/issues/187)) ([36ff85f](https://github.com/dataquail/chernabog/commit/36ff85f187b1f566c534c8009808d4dc2a53a864))
* fencing and change reporting cover every write a capability declares, without the engine naming methods ([#211](https://github.com/dataquail/chernabog/issues/211)) ([8632c19](https://github.com/dataquail/chernabog/commit/8632c19c178ab023c554ddeac6c47fb549bdc459)), closes [#205](https://github.com/dataquail/chernabog/issues/205)
* flows declare their own settings, and core's settings are only the engine's ([#214](https://github.com/dataquail/chernabog/issues/214)) ([0037fdd](https://github.com/dataquail/chernabog/commit/0037fddf168d4144a716e301979637d13b1537e7))
* implement adopts an open pull request that already closes its issue, instead of implementing it again ([#191](https://github.com/dataquail/chernabog/issues/191)) ([425803c](https://github.com/dataquail/chernabog/commit/425803c5d190cef04eddc0bba7f5df8af680846a))
* Implement and Hybrid blocks take a base branch per item, not only repo.baseBranch ([#168](https://github.com/dataquail/chernabog/issues/168)) ([1f716ea](https://github.com/dataquail/chernabog/commit/1f716eabe15863f27173ca083a54fed355080c1e))
* markers: a run registers what it put on an item, and the daemon takes it off however the run ends ([#164](https://github.com/dataquail/chernabog/issues/164)) ([fdca485](https://github.com/dataquail/chernabog/commit/fdca4854162d396cec044d9589fc6352c0207600))
* **recipes:** an epic recipe that implements an epic's tasks as stacked pull requests ([#193](https://github.com/dataquail/chernabog/issues/193)) ([0fe6ebd](https://github.com/dataquail/chernabog/commit/0fe6ebd023a2ef5e0fa87b9a4209222ece449ca7))
* **recipes:** an epic with ship set lands its layers, bottom to top, once each is approved ([#220](https://github.com/dataquail/chernabog/issues/220)) ([e614164](https://github.com/dataquail/chernabog/commit/e614164a5bbbac95175d439e97dabdb0f1b93a9e))
* **recipes:** an epic's tasks implemented at once is its atOnce setting ([#221](https://github.com/dataquail/chernabog/issues/221)) ([9a8f1f2](https://github.com/dataquail/chernabog/commit/9a8f1f21a9da0ca2a68005674e8bb75556c42ba0))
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
* runs preparing worktrees at once no longer collide on the checkout's git locks ([#212](https://github.com/dataquail/chernabog/issues/212)) ([#213](https://github.com/dataquail/chernabog/issues/213)) ([d4ee04b](https://github.com/dataquail/chernabog/commit/d4ee04b7403c77d27e935436101f0bc6e0d41ed4))
* **sdk:** addressing a review stops for a person when the author leaves edits uncommitted ([#194](https://github.com/dataquail/chernabog/issues/194)) ([657528d](https://github.com/dataquail/chernabog/commit/657528dfc6288a348a27585cab9f11f964e6d2a6)), closes [#192](https://github.com/dataquail/chernabog/issues/192)

## [0.10.0](https://github.com/dataquail/chernabog/compare/v0.9.0...v0.10.0) (2026-10-28)


### ⚠ BREAKING CHANGES

* after upgrading, an enrolled repo's implement and human-initiated flows (and any flow of its own that calls Implement.claim or Hybrid.claim) take a claim ref that only Claims.releasing lets go when the run ends. Update them with `chernabog recipes diff` / `recipes add`, or wrap the run in `Claims.releasing(Claims.issue(issue))`, then `chernabog trust` the repo. Until then, `chernabog cancel <run>` on the run a skip names deletes the claim ref it left.
* engines.chernabog in .chernabog/package.json is refused, as is a manifest without an @chernabog/sdk pin; run chernabog recipes upgrade. An older chernabog refuses machine config and state.db once this one has stamped them; restore the copy in ~/.config/chernabog/backups/ to roll back.

### Features

* a person's Yes, not the agent, opens the pull request on the hybrid path ([#128](https://github.com/dataquail/chernabog/issues/128)) ([5f6e7c9](https://github.com/dataquail/chernabog/commit/5f6e7c9fd8477f8e16ff2cf821ee156f1841700e))
* a plan recipe: an agent turns a spec issue into an epic of ordered sub-issues ([#140](https://github.com/dataquail/chernabog/issues/140)) ([28e264f](https://github.com/dataquail/chernabog/commit/28e264f2858673f57c5eac7a0b35a3a7c7f9a76d))
* a resolve-conflicts recipe, and review/re-review leave a conflicting approval to it ([#118](https://github.com/dataquail/chernabog/issues/118)) ([4a1cd50](https://github.com/dataquail/chernabog/commit/4a1cd50da7cc3156069c9544e67f6747a0fba785))
* a run's changes here and a persona's GitHub notifications tick flows right away, not on the next cron tick ([#141](https://github.com/dataquail/chernabog/issues/141)) ([ad9ef65](https://github.com/dataquail/chernabog/commit/ad9ef65eae0352021a27e1f54b3e14340ee61c01))
* cancel a run in flight with chernabog cancel ([#119](https://github.com/dataquail/chernabog/issues/119)) ([926ead3](https://github.com/dataquail/chernabog/commit/926ead37a46aa2ed173c93dc884691e7ff80a82f))
* chernabog decides which repos' flows it runs, and state and runs survive an upgrade ([#124](https://github.com/dataquail/chernabog/issues/124)) ([ad7132d](https://github.com/dataquail/chernabog/commit/ad7132d6de135420f9c6690b0aa70cb0b6935727))
* claims are refs of their own, apart from the work branch ([#139](https://github.com/dataquail/chernabog/issues/139)) ([3fe9282](https://github.com/dataquail/chernabog/commit/3fe928220e25992096408a697641b8bff4bde5cf))
* **recipes:** recipes as packages: @chernabog/recipes on its own cadence, company recipe packages, and flows that import a recipe ([#130](https://github.com/dataquail/chernabog/issues/130)) ([1d076c5](https://github.com/dataquail/chernabog/commit/1d076c5087bc48f18d91604878369354a1e21711))
* rehearse a flow end to end on a scratch repo, with stand-ins for the agent ([#121](https://github.com/dataquail/chernabog/issues/121)) ([c909932](https://github.com/dataquail/chernabog/commit/c909932e0fa210cafe90871d0469a37eff6efc8a))
* **tui:** tabs by project and persona, runs you can scan by issue and PR, a run's step history and work threads ([#127](https://github.com/dataquail/chernabog/issues/127)) ([2a5c035](https://github.com/dataquail/chernabog/commit/2a5c035b82a3f67a8444384aae77383382fe5cef))


### Bug Fixes

* the release PR's SDK bump moves the SDK range this binary runs, and its tests pass before npm has it ([#131](https://github.com/dataquail/chernabog/issues/131)) ([7daa1b8](https://github.com/dataquail/chernabog/commit/7daa1b8b05607da21d75425e6d74c1420d7b7818))

## [0.9.0](https://github.com/dataquail/chernabog/compare/v0.8.0...v0.9.0) (2026-10-23)


### ⚠ BREAKING CHANGES

* flows that let errors through no longer compile, and GitHub.merge fails with MergeRefused instead of returning MergeOutcome. Repos move their baked flows with `chernabog recipes diff`.

### Features

* a flow with no trigger is manual, and runs only when a person names its work ([#74](https://github.com/dataquail/chernabog/issues/74)) ([#111](https://github.com/dataquail/chernabog/issues/111)) ([2e1c539](https://github.com/dataquail/chernabog/commit/2e1c5394eafe9473819a21c4174b9a13fa56ef96))
* enroll as a plan and an apply, and every machine-config write through the enrolled repo ([#93](https://github.com/dataquail/chernabog/issues/93)) ([925e97d](https://github.com/dataquail/chernabog/commit/925e97d1135e742d129d8193aae8ca692a3dd6e6))
* let a person's session push changes to humanOnlyPaths on the hybrid path ([#72](https://github.com/dataquail/chernabog/issues/72)) ([#73](https://github.com/dataquail/chernabog/issues/73)) ([9b0d0a3](https://github.com/dataquail/chernabog/commit/9b0d0a391f3811b815278f622534d45a84724068))
* pause and resume as use-cases over an enrolled-repos repository, keyed by slug ([#84](https://github.com/dataquail/chernabog/issues/84)) ([e629c96](https://github.com/dataquail/chernabog/commit/e629c96cf81eae52c46648267ad82dca6f8649ac))
* recipes and init's scaffold as a module, `recipes add` asking between a list and an add ([#94](https://github.com/dataquail/chernabog/issues/94)) ([c647baf](https://github.com/dataquail/chernabog/commit/c647baf7b097e6e534100837cc830d3dac6c5456))
* setup as a plan and an apply over the machine module, the CLI asking between ([#92](https://github.com/dataquail/chernabog/issues/92)) ([9bf3f08](https://github.com/dataquail/chernabog/commit/9bf3f08dc423bf924b3bd12eece6092d58d9f5a5))
* show review requests no machine here serves, in doctor, enroll and status ([#76](https://github.com/dataquail/chernabog/issues/76)) ([#79](https://github.com/dataquail/chernabog/issues/79)) ([bb136fc](https://github.com/dataquail/chernabog/commit/bb136fc3c6afe99c8d7ad9710ff9d484211a7564))
* status and logs as adapters over use-cases, each with --json ([#90](https://github.com/dataquail/chernabog/issues/90)) ([bb22fd9](https://github.com/dataquail/chernabog/commit/bb22fd9621e4844f81612e144d9855289136e200))
* stopping takes at most 3 seconds, and a second Ctrl-C exits at once ([#106](https://github.com/dataquail/chernabog/issues/106)) ([2b7fbbd](https://github.com/dataquail/chernabog/commit/2b7fbbd8b14f2c4a32c26d64636d873bc1033e14))
* trust as its own module, with the trust command over its use-case ([#85](https://github.com/dataquail/chernabog/issues/85)) ([2270d3b](https://github.com/dataquail/chernabog/commit/2270d3ba80df2e8a145db882949630404497db9d))
* typed SDK errors; flows handle the work's errors, and setup errors stop a persona before its flows run ([#75](https://github.com/dataquail/chernabog/issues/75)) ([#78](https://github.com/dataquail/chernabog/issues/78)) ([d6cc447](https://github.com/dataquail/chernabog/commit/d6cc4472f1ce24624db8091ba21991964ac6c126))


### Bug Fixes

* a start a crash interrupts is finished at the next startup ([#105](https://github.com/dataquail/chernabog/issues/105)) ([ce18884](https://github.com/dataquail/chernabog/commit/ce1888418e727f463608f09f2883f8a5ded0dd64))
* changes to machine config, paused.json and trust.json take turns ([#109](https://github.com/dataquail/chernabog/issues/109)) ([fa77dd4](https://github.com/dataquail/chernabog/commit/fa77dd4d4344badd8bf53109e202c869afa9c763))
* replace state files whole, so an interrupted write can't empty them ([#108](https://github.com/dataquail/chernabog/issues/108)) ([cb4693e](https://github.com/dataquail/chernabog/commit/cb4693eedbdef93505e31dc6fe06e314d501ca4c))
* restart the daemon once per trusted tree, not every five minutes while a repo fails to load ([#77](https://github.com/dataquail/chernabog/issues/77)) ([#81](https://github.com/dataquail/chernabog/issues/81)) ([a30b72e](https://github.com/dataquail/chernabog/commit/a30b72ec2b4445b53aa9d1ada2d0a9f48d3ef6cd))
* the engine's lock can't be deleted by a process starting alongside it ([#110](https://github.com/dataquail/chernabog/issues/110)) ([47cb0a8](https://github.com/dataquail/chernabog/commit/47cb0a8f09e760d1057516ca8f5a59975b2313bb))

## [0.8.0](https://github.com/dataquail/chernabog/compare/v0.7.0...v0.8.0) (2026-10-22)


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
* set up personas at install, and choose flows per persona at enrollment ([#51](https://github.com/dataquail/chernabog/issues/51)) ([#61](https://github.com/dataquail/chernabog/issues/61)) ([9a31b2f](https://github.com/dataquail/chernabog/commit/9a31b2f1378274bf159d6c8b3237e8ec6659cc97))
* show how a repo's flows differ from the current recipes, with chernabog recipes diff ([#67](https://github.com/dataquail/chernabog/issues/67)) ([#70](https://github.com/dataquail/chernabog/issues/70)) ([33ed21b](https://github.com/dataquail/chernabog/commit/33ed21b86cdca23485618b6915991c8b1ce3abec))
* start an issue with a person on the hybrid path, with a human-initiated flow a repo writes itself ([#66](https://github.com/dataquail/chernabog/issues/66)) ([0122fd8](https://github.com/dataquail/chernabog/commit/0122fd8ca4d514c804cb7cbdf36c9a3af840b9e4))
* **tui:** override a persona's flows, schedules and accounts in the live view ([#52](https://github.com/dataquail/chernabog/issues/52)) ([#63](https://github.com/dataquail/chernabog/issues/63)) ([b0b6357](https://github.com/dataquail/chernabog/commit/b0b6357484d1348173c616658e46d548a4dfd7f4))


### Bug Fixes

* **engine:** list an ambiguous run id's matches in sorted order ([#59](https://github.com/dataquail/chernabog/issues/59)) ([e39a190](https://github.com/dataquail/chernabog/commit/e39a1909b6070efe8708c25c624364b89ad2bde5))

## [0.7.0](https://github.com/dataquail/chernabog/compare/v0.6.1...v0.7.0) (2026-10-20)


### Features

* give a flow's steps their own agents by role ([#38](https://github.com/dataquail/chernabog/issues/38)) ([3c1293e](https://github.com/dataquail/chernabog/commit/3c1293e94adbc5be78a365d2092deccbf955f11f))
* key a flow by its own label, and let a run own its pull request ([#39](https://github.com/dataquail/chernabog/issues/39)) ([80ea827](https://github.com/dataquail/chernabog/commit/80ea8274c41efc8ff90e6bb539368031c64be9c1))
* PullRequest.merge, which merges only when that is safe ([#41](https://github.com/dataquail/chernabog/issues/41)) ([55559d1](https://github.com/dataquail/chernabog/commit/55559d1ea8685ced3a8644eb2f09b6da5c6a3af2))
* run a review without relabelling, and hand off without needs-review ([#37](https://github.com/dataquail/chernabog/issues/37)) ([1f4495e](https://github.com/dataquail/chernabog/commit/1f4495e5e9cb8f46d143ecb74c773b4cbe63634c))
* steps to re-check a review and to consider its findings ([#40](https://github.com/dataquail/chernabog/issues/40)) ([5f45794](https://github.com/dataquail/chernabog/commit/5f457946c87029d53aa4f328513ab22ff1c99894))


### Bug Fixes

* pick up a repo enrolled while the daemon runs, without a manual restart ([#31](https://github.com/dataquail/chernabog/issues/31)) ([bcf17dd](https://github.com/dataquail/chernabog/commit/bcf17dd3b34de4a07eca53204d8830037879c268))

## [0.6.1](https://github.com/dataquail/chernabog/compare/v0.6.0...v0.6.1) (2026-10-20)


### Bug Fixes

* keep Orca sessions alive while they run, and hand failed runs to a person ([#28](https://github.com/dataquail/chernabog/issues/28)) ([bb1902d](https://github.com/dataquail/chernabog/commit/bb1902de03f467e4362e00639c47a801212eb010))

## [0.6.0](https://github.com/dataquail/chernabog/compare/v0.5.0...v0.6.0) (2026-10-20)


### Features

* log a Claude account in with a token from an environment variable ([#21](https://github.com/dataquail/chernabog/issues/21)) ([b566281](https://github.com/dataquail/chernabog/commit/b56628102c9a8dee19aac3e67b3ffde68c9c9234))


### Bug Fixes

* read the Claude login on Linux, and accept a usage window not yet running ([#20](https://github.com/dataquail/chernabog/issues/20)) ([0520bd2](https://github.com/dataquail/chernabog/commit/0520bd2b9deb41c43ecb1b1c9242e52370b3675b))

## [0.5.0](https://github.com/dataquail/chernabog/compare/v0.4.0...v0.5.0) (2026-10-20)


### Features

* choose which flows run on this machine when enrolling ([#10](https://github.com/dataquail/chernabog/issues/10)) ([4fe7d7b](https://github.com/dataquail/chernabog/commit/4fe7d7b9e6d542cd79b7de7eacd325164200038f))
* name the GitHub users whose machines run a repo's flows ([#15](https://github.com/dataquail/chernabog/issues/15)) ([33503b5](https://github.com/dataquail/chernabog/commit/33503b595e79cbe109aef6564ee22e005279ce9d))
* route work to machines by assignee or requested reviewer ([#19](https://github.com/dataquail/chernabog/issues/19)) ([4aa9cbe](https://github.com/dataquail/chernabog/commit/4aa9cbe0652a1907e03c79f5004db184802c3595)), closes [#18](https://github.com/dataquail/chernabog/issues/18)
* show runners in enroll's flow picker and in doctor ([#16](https://github.com/dataquail/chernabog/issues/16)) ([c5d8cb7](https://github.com/dataquail/chernabog/commit/c5d8cb7c4b7c58b4f8e8411820a9889e5c9259e7))
* turn a flow off or on from the live view ([#12](https://github.com/dataquail/chernabog/issues/12)) ([075e5d7](https://github.com/dataquail/chernabog/commit/075e5d7c468df9d435ac5724e46cd2221755ab57))


### Bug Fixes

* let local.yaml's schedule beat every schedule the team sets ([#9](https://github.com/dataquail/chernabog/issues/9)) ([ee79a51](https://github.com/dataquail/chernabog/commit/ee79a51111c62ce4defd3f57d3e3a04ec65da79f))
* restart the daemon on an edit to local.yaml ([#11](https://github.com/dataquail/chernabog/issues/11)) ([63bc682](https://github.com/dataquail/chernabog/commit/63bc682de63e39dce2b57b8aa6f497615c0d0cc4))

## [0.4.0](https://github.com/dataquail/chernabog/compare/v0.3.0...v0.4.0) (2026-10-19)


### Features

* install with Homebrew ([#5](https://github.com/dataquail/chernabog/issues/5)) ([fc4e34d](https://github.com/dataquail/chernabog/commit/fc4e34d394056ff14e92e92e302c9278842803d4))

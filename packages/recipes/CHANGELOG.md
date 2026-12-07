# Changelog

## [0.10.0](https://github.com/dataquail/chernabog/compare/recipes-v0.9.0...recipes-v0.10.0) (2026-12-07)


### ⚠ BREAKING CHANGES

* **recipes:** @chernabog/recipes ships no TypeScript flows. A repo whose config.yaml imports one (flows.<name>.from: "@chernabog/recipes/<name>") fails to load once it updates the package; copy the organism instead. pr.baseSettled raises StepFailed alone.
* **sdk:** pr.merge and the pr.landing molecule have a pending outcome a document must route. Neither has been released.
* **sdk:** the implement organism parks on CI, and no block parks a document's run ([#855](https://github.com/dataquail/chernabog/issues/855))
* **sdk:** every block an atom, and documents say what each error means ([#841](https://github.com/dataquail/chernabog/issues/841))
* **sdk:** atoms raise their errors, and organisms say what each means ([#839](https://github.com/dataquail/chernabog/issues/839))
* **sdk:** every park site records a phase of its own ([#600](https://github.com/dataquail/chernabog/issues/600))
* **sdk:** Events.baseCiCompleted is removed from @chernabog/sdk. A finished CI run routes as a ci-run item, which Events.ciRunCompleted (the epic) and Events.mergeCiCompleted (post-merge) declare. A repo's copied recipes move with chernabog recipes upgrade, which every repo already needs for the core 2.0.0 floor.
* **sdk:** a flow parks with Phases.park, not awaitSignal; Plan.awaitAnswer takes the spec; Plan.propose no longer records proposed; epic.park requires epic and progress; a binary refuses an SDK from before this release.
* @chernabog/core is the binary's contract with every repo's flows, and each repo runs the @chernabog/sdk it pins ([#167](https://github.com/dataquail/chernabog/issues/167))

### Features

* @chernabog/core is the binary's contract with every repo's flows, and each repo runs the @chernabog/sdk it pins ([#167](https://github.com/dataquail/chernabog/issues/167)) ([4c9db37](https://github.com/dataquail/chernabog/commit/4c9db376061ce357cd9ceddfd367aa94210bfa07))
* a post-merge recipe watches CI on a merged pull request's merge commit, and files a follow-up issue when it's red ([#196](https://github.com/dataquail/chernabog/issues/196)) ([9ff6f8a](https://github.com/dataquail/chernabog/commit/9ff6f8a16a548dec50f4d190b3314df187f24738))
* flows declare their own settings, and core's settings are only the engine's ([#214](https://github.com/dataquail/chernabog/issues/214)) ([0037fdd](https://github.com/dataquail/chernabog/commit/0037fddf168d4144a716e301979637d13b1537e7))
* hold an approved merge while CI on the base branch is red, rather than handing the pull request to a person ([#292](https://github.com/dataquail/chernabog/issues/292)) ([0ec429b](https://github.com/dataquail/chernabog/commit/0ec429b4ababedae53b6ee0ba4a0546a0e0cfe8a))
* implement adopts an open pull request that already closes its issue, instead of implementing it again ([#191](https://github.com/dataquail/chernabog/issues/191)) ([425803c](https://github.com/dataquail/chernabog/commit/425803c5d190cef04eddc0bba7f5df8af680846a))
* Implement and Hybrid blocks take a base branch per item, not only repo.baseBranch ([#168](https://github.com/dataquail/chernabog/issues/168)) ([1f716ea](https://github.com/dataquail/chernabog/commit/1f716eabe15863f27173ca083a54fed355080c1e))
* **recipes:** address-review ends a CI job on its fix's pending CI and resumes from the record ([#516](https://github.com/dataquail/chernabog/issues/516)) ([0977189](https://github.com/dataquail/chernabog/commit/097718933d92706cb1f8b6b541c0750722a89dcd))
* **recipes:** an epic recipe that implements an epic's tasks as stacked pull requests ([#193](https://github.com/dataquail/chernabog/issues/193)) ([0fe6ebd](https://github.com/dataquail/chernabog/commit/0fe6ebd023a2ef5e0fa87b9a4209222ece449ca7))
* **recipes:** an epic with ship set lands its layers, bottom to top, once each is approved ([#220](https://github.com/dataquail/chernabog/issues/220)) ([e614164](https://github.com/dataquail/chernabog/commit/e614164a5bbbac95175d439e97dabdb0f1b93a9e))
* **recipes:** an epic's tasks implemented at once is its atOnce setting ([#221](https://github.com/dataquail/chernabog/issues/221)) ([9a8f1f2](https://github.com/dataquail/chernabog/commit/9a8f1f21a9da0ca2a68005674e8bb75556c42ba0))
* **recipes:** implement ends a CI job on pending CI and resumes from the issue's record ([#515](https://github.com/dataquail/chernabog/issues/515)) ([0f21f25](https://github.com/dataquail/chernabog/commit/0f21f254bb78b425640c8f5abad4b988a7ef4980))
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
* **recipes:** the re-review organism re-checks its own review and lands through pr.landing ([#857](https://github.com/dataquail/chernabog/issues/857)) ([b92ce86](https://github.com/dataquail/chernabog/commit/b92ce8613224480b9111572faa8544e3da372134))
* **recipes:** the resolve-conflicts organism checks its merge with change.check and parks on its CI ([#872](https://github.com/dataquail/chernabog/issues/872)) ([b1982d2](https://github.com/dataquail/chernabog/commit/b1982d29e33b2d4a083c246acac90254e81e5007))
* **recipes:** the review organism lands through pr.landing and parks a held merge ([#856](https://github.com/dataquail/chernabog/issues/856)) ([e5c9a40](https://github.com/dataquail/chernabog/commit/e5c9a40f80c5c4b40a291aa35141626af562a41f))
* routing is the flow's decision, not the engine's ([#215](https://github.com/dataquail/chernabog/issues/215)) ([805af1a](https://github.com/dataquail/chernabog/commit/805af1afb5cccbd2aacfad998771aa3d032bf7cc)), closes [#204](https://github.com/dataquail/chernabog/issues/204)
* runs whose issue or pull request goes away end as superseded (flows' stillValid, checked by the daemon) ([#160](https://github.com/dataquail/chernabog/issues/160)) ([c0bbcfb](https://github.com/dataquail/chernabog/commit/c0bbcfbcd76c5f7c1a85c15bc95b0a8e755fd858))
* **runs:** steps' ends and outcomes, a flow's lanes, and run log lines tagged with their step ([#351](https://github.com/dataquail/chernabog/issues/351)) ([871584c](https://github.com/dataquail/chernabog/commit/871584c555c2674a5c7b5afe2c82795516a032ef))
* **sdk:** a finished CI run wakes only what waits on it ([#555](https://github.com/dataquail/chernabog/issues/555)) ([c38058b](https://github.com/dataquail/chernabog/commit/c38058b9685e8fae0606580a770ab3c72fc757c5))
* **sdk:** a park is always a record ([#550](https://github.com/dataquail/chernabog/issues/550)) ([5411cca](https://github.com/dataquail/chernabog/commit/5411cca5b4b0940b8bb315f416509a1a525476ac))
* **sdk:** a park's within reads a team's duration setting, and a held merge says how long it held ([#867](https://github.com/dataquail/chernabog/issues/867)) ([1f3a47b](https://github.com/dataquail/chernabog/commit/1f3a47b58d1b374bf3cf284f14fee379f7198215))
* **sdk:** a pull request that changes a feature file is handed to a person ([#596](https://github.com/dataquail/chernabog/issues/596)) ([821dbd1](https://github.com/dataquail/chernabog/commit/821dbd12767745d2326209c09575f8993e9f47c4))
* **sdk:** a repeat exits with a named value, routed by its on:, and is bounded by a round limit ([#850](https://github.com/dataquail/chernabog/issues/850)) ([5387d1a](https://github.com/dataquail/chernabog/commit/5387d1aeeb09b9c28856b7b389c3825b45226832))
* **sdk:** an adopted pull request's wait for CI parks on the issue's record, and every CI park counts ciTimeout from `since` (audit W5) ([#542](https://github.com/dataquail/chernabog/issues/542)) ([841ae94](https://github.com/dataquail/chernabog/commit/841ae946f50f4205d3b7d71021686e452da5b936))
* **sdk:** an epic task's pending CI leaves its lane and the epic parks with it (audit W7, task CI) ([#543](https://github.com/dataquail/chernabog/issues/543)) ([db7a663](https://github.com/dataquail/chernabog/commit/db7a663d1e1d8755455de824ac6bcf04a004cf19))
* **sdk:** an epic's stack refresh parks on its pending CI and resumes from the epic's record ([#546](https://github.com/dataquail/chernabog/issues/546)) ([31bf391](https://github.com/dataquail/chernabog/commit/31bf391ef7c564879cb9f09ecab35d5b9c84c42e))
* **sdk:** an optional input is growth, and address-review checks its fix with change.check ([#869](https://github.com/dataquail/chernabog/issues/869)) ([0068356](https://github.com/dataquail/chernabog/commit/0068356f01c4360d6dc6c088ca71e6cb67e65b0f))
* **sdk:** atoms raise their errors, and organisms say what each means ([#839](https://github.com/dataquail/chernabog/issues/839)) ([94a4c11](https://github.com/dataquail/chernabog/commit/94a4c11e834071059fe5d17b178412aa8681a3b7))
* **sdk:** every block an atom, and documents say what each error means ([#841](https://github.com/dataquail/chernabog/issues/841)) ([3e51b07](https://github.com/dataquail/chernabog/commit/3e51b07c72bd043668f62fd93380ee8e103fb408))
* **sdk:** every park site records a phase of its own ([#600](https://github.com/dataquail/chernabog/issues/600)) ([c706dc3](https://github.com/dataquail/chernabog/commit/c706dc3c98c681ee9635469a9720324198ee3c19))
* **sdk:** flows declare the GitHub events that wake them, and a workflow's on: block is built from them ([#466](https://github.com/dataquail/chernabog/issues/466)) ([04948af](https://github.com/dataquail/chernabog/commit/04948af6f4cfb91edf78ac10166612c42de730c0))
* **sdk:** handing an item to a person records a with-person phase; the needs-human label is its projection ([#595](https://github.com/dataquail/chernabog/issues/595)) ([1206b32](https://github.com/dataquail/chernabog/commit/1206b32c5cd005666546251cc43015139bfa18b0))
* **sdk:** implement holds a blocked issue, and leaves an epic run's tasks to it ([#188](https://github.com/dataquail/chernabog/issues/188)) ([4f66c12](https://github.com/dataquail/chernabog/commit/4f66c121764859caa0b31a893f09d05bdd0379b2)), closes [#177](https://github.com/dataquail/chernabog/issues/177)
* **sdk:** molecules named by package and major, with contract and body hashes in the plan ([#846](https://github.com/dataquail/chernabog/issues/846)) ([4026776](https://github.com/dataquail/chernabog/commit/4026776bf655f5c5875e62869b334b3fcd5f9f0f))
* **sdk:** molecules, the layer between atoms and organisms ([#838](https://github.com/dataquail/chernabog/issues/838)) ([e1e040e](https://github.com/dataquail/chernabog/commit/e1e040eba8f36a1cd4dce4e6d1a3259057138bb4))
* **sdk:** one projector writes the status labels from the ledger; no flow writes one directly ([#632](https://github.com/dataquail/chernabog/issues/632)) ([c05d742](https://github.com/dataquail/chernabog/commit/c05d742acbd231de3d4e54e2e0f6adb6b9b12af9))
* **sdk:** pr.merge says pending, and the review organisms park until CI settles ([#865](https://github.com/dataquail/chernabog/issues/865)) ([9eb85bc](https://github.com/dataquail/chernabog/commit/9eb85bc0ecc40d85e964dfb7c716fce5573a822d))
* **sdk:** read a molecule's remaining outcome without nesting under it ([#848](https://github.com/dataquail/chernabog/issues/848)) ([f7a0e50](https://github.com/dataquail/chernabog/commit/f7a0e50a16858898cc33f387ea04f74ef8eb051a))
* **sdk:** resolve-conflicts' wait for CI on its merge parks over the review phase and puts it back (audit W6) ([#541](https://github.com/dataquail/chernabog/issues/541)) ([e891a3f](https://github.com/dataquail/chernabog/commit/e891a3f3f42d76ff97637fd796c4717e370f2999))
* **sdk:** run the review loop on recorded phases ([#454](https://github.com/dataquail/chernabog/issues/454)) ([561f1d5](https://github.com/dataquail/chernabog/commit/561f1d5324fc50519473a84398c80cf9b90d677d))
* **sdk:** sources hold an item whose record has an unknown writer or an undeclared transition (ADR 21, decision 5) ([#548](https://github.com/dataquail/chernabog/issues/548)) ([78d8d0b](https://github.com/dataquail/chernabog/commit/78d8d0ba8115f95462204feb8e74f75eb0610681))
* **sdk:** the implement organism parks on CI, and no block parks a document's run ([#855](https://github.com/dataquail/chernabog/issues/855)) ([3ba5a44](https://github.com/dataquail/chernabog/commit/3ba5a44eadbb5cc55752d5eaf54670bbdcd61f1c))
* **sdk:** the reviewer App reviews by its check, found by CI and its label ([#792](https://github.com/dataquail/chernabog/issues/792)) ([#800](https://github.com/dataquail/chernabog/issues/800)) ([85a94ba](https://github.com/dataquail/chernabog/commit/85a94bae34ac9fc88c141865b16cc7ea68021d48))
* the config branch is GitHub's default, and a flow's work targets its own base ([#216](https://github.com/dataquail/chernabog/issues/216)) ([4a4ffd5](https://github.com/dataquail/chernabog/commit/4a4ffd5c0bb81aa58c232c339f07827d006258be))


### Bug Fixes

* **recipes:** a re-review requests changes only for a blocking finding, and fixes keep the pull request's description current ([#337](https://github.com/dataquail/chernabog/issues/337)) ([c545d57](https://github.com/dataquail/chernabog/commit/c545d571df549c91806f00882e66086f2c5b8e36))
* **recipes:** a repo that checks its titles gets conventional commits, and CI fixes edit a failing title ([#247](https://github.com/dataquail/chernabog/issues/247)) ([6e7c51a](https://github.com/dataquail/chernabog/commit/6e7c51a9daf3aad93ea7dc3a66c8ddcf868ed7de))
* **recipes:** address-review and resolve-conflicts own the pull request they push to, so they never push to its branch at once ([#200](https://github.com/dataquail/chernabog/issues/200)) ([2ca2dc5](https://github.com/dataquail/chernabog/commit/2ca2dc5045c5f8d507489fdc9f2f563cde81da17))
* **recipes:** an approved layer of a stack waits for the layer below, rather than going to a person ([#219](https://github.com/dataquail/chernabog/issues/219)) ([4f450ab](https://github.com/dataquail/chernabog/commit/4f450ab73f79751a630e7c30ecd0594c0726519b))
* **recipes:** an epic reads its layers again when the review flow merged one it was landing ([#784](https://github.com/dataquail/chernabog/issues/784)) ([178a465](https://github.com/dataquail/chernabog/commit/178a4656b7f6841337bff12d2f9a1a1a0e849cda))
* **recipes:** an epic task whose layer below merges as its pull request opens goes onto the branch that layer merged into ([#345](https://github.com/dataquail/chernabog/issues/345)) ([81db861](https://github.com/dataquail/chernabog/commit/81db861597a67f2b7d2887624bedcf1dbadc3866))
* **recipes:** an epic task whose layer below merges mid-task opens on the branch that layer merged into ([#265](https://github.com/dataquail/chernabog/issues/265)) ([114033d](https://github.com/dataquail/chernabog/commit/114033db536953a9c8a399bc13e0ef31c2aa684b))
* **recipes:** resolve-conflicts records a squash-merged layer below before merging its base ([#347](https://github.com/dataquail/chernabog/issues/347)) ([94b5d7d](https://github.com/dataquail/chernabog/commit/94b5d7d2793797442d2fa46f792d71e449600101))
* **recipes:** support @chernabog/sdk 0.11 ([#438](https://github.com/dataquail/chernabog/issues/438)) ([d2e58f1](https://github.com/dataquail/chernabog/commit/d2e58f129bdf1f9a4a649944b358905fdc6bdd50))
* review, address-review and merge treat a pull request stacked on another branch as a layer ([#185](https://github.com/dataquail/chernabog/issues/185)) ([9b834b8](https://github.com/dataquail/chernabog/commit/9b834b8e06b5c52a76de925183a106fbea643c82))
* **sdk:** a merge held in a CI job is taken up again once the base is green, or its hold runs out ([#533](https://github.com/dataquail/chernabog/issues/533)) ([d2a239d](https://github.com/dataquail/chernabog/commit/d2a239dec1c352ce862e338ef62298ab1e576ced))
* **sdk:** a park names its persona, and the review organisms' parks are never stranded ([#866](https://github.com/dataquail/chernabog/issues/866)) ([e0398df](https://github.com/dataquail/chernabog/commit/e0398dfe750d5adf5703270c59612cc840fb8d90))
* **sdk:** a plan parked in a CI job is taken up again once a person answers it, or nobody does in time ([#532](https://github.com/dataquail/chernabog/issues/532)) ([5184586](https://github.com/dataquail/chernabog/commit/51845865e3b6fcc064b4380be501a5d6bc6e0c5c))
* **sdk:** an adopted draft parked in a CI job is taken up again once it is ready or its time is up ([#530](https://github.com/dataquail/chernabog/issues/530)) ([c345905](https://github.com/dataquail/chernabog/commit/c345905d7b2e8d81d91126b5313a5f3b3f7cdd40))
* **sdk:** an epic parked between rounds is taken up again only once a layer changes, from its record ([#536](https://github.com/dataquail/chernabog/issues/536)) ([0175a97](https://github.com/dataquail/chernabog/commit/0175a9796523665c5b29ade58c5c99a288664e8f))
* **sdk:** in-run waits stay inside a spoke's bound, and a document reads its parks back ([#862](https://github.com/dataquail/chernabog/issues/862)) ([7022a48](https://github.com/dataquail/chernabog/commit/7022a482a49c37e380e45eceefbaa7a02f8577b9))
* **sdk:** issue, plan and epic sources read with-person from the record, not the needs-human label ([#606](https://github.com/dataquail/chernabog/issues/606)) ([0428070](https://github.com/dataquail/chernabog/commit/042807057009f2038ee88b19881547d94d564fe1))
* **sdk:** post-merge knows a merge was watched by its watched record, not the comment marker ([#539](https://github.com/dataquail/chernabog/issues/539)) ([7c415c5](https://github.com/dataquail/chernabog/commit/7c415c5b1dc574c718399173bb97a343c646c09b))
* **sdk:** post-merge parks on a merge commit's pending push CI and resumes from its record ([#540](https://github.com/dataquail/chernabog/issues/540)) ([d61318e](https://github.com/dataquail/chernabog/commit/d61318ec9cbb616934dbdcab7d5b42f2197c8c43))
* **sdk:** pull request sources read with-person from the record, not the needs-human label ([#607](https://github.com/dataquail/chernabog/issues/607)) ([b9fe002](https://github.com/dataquail/chernabog/commit/b9fe002996f76e22991a463a5050e4f8971c16c2))
* **sdk:** take a parked plan up the same way in the recipe and the document ([#740](https://github.com/dataquail/chernabog/issues/740)) ([f959350](https://github.com/dataquail/chernabog/commit/f959350122c2b28dc85f213cd8180bdc21adf3c2)), closes [#710](https://github.com/dataquail/chernabog/issues/710)
* the pre-commit hook runs the fast checks, not the tests, so an agent's commit lands before it answers ([#199](https://github.com/dataquail/chernabog/issues/199)) ([e4b56a8](https://github.com/dataquail/chernabog/commit/e4b56a89d13f29e4e9765a632a4ecd52979c8d3f)), closes [#198](https://github.com/dataquail/chernabog/issues/198)

## [0.9.0](https://github.com/dataquail/chernabog/compare/recipes-v0.8.0...recipes-v0.9.0) (2026-12-07)


### ⚠ BREAKING CHANGES

* **recipes:** @chernabog/recipes ships no TypeScript flows. A repo whose config.yaml imports one (flows.<name>.from: "@chernabog/recipes/<name>") fails to load once it updates the package; copy the organism instead. pr.baseSettled raises StepFailed alone.
* **sdk:** pr.merge and the pr.landing molecule have a pending outcome a document must route. Neither has been released.
* **sdk:** the implement organism parks on CI, and no block parks a document's run ([#855](https://github.com/dataquail/chernabog/issues/855))
* **sdk:** every block an atom, and documents say what each error means ([#841](https://github.com/dataquail/chernabog/issues/841))
* **sdk:** atoms raise their errors, and organisms say what each means ([#839](https://github.com/dataquail/chernabog/issues/839))

### Features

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
* **sdk:** a park's within reads a team's duration setting, and a held merge says how long it held ([#867](https://github.com/dataquail/chernabog/issues/867)) ([1f3a47b](https://github.com/dataquail/chernabog/commit/1f3a47b58d1b374bf3cf284f14fee379f7198215))
* **sdk:** a repeat exits with a named value, routed by its on:, and is bounded by a round limit ([#850](https://github.com/dataquail/chernabog/issues/850)) ([5387d1a](https://github.com/dataquail/chernabog/commit/5387d1aeeb09b9c28856b7b389c3825b45226832))
* **sdk:** an optional input is growth, and address-review checks its fix with change.check ([#869](https://github.com/dataquail/chernabog/issues/869)) ([0068356](https://github.com/dataquail/chernabog/commit/0068356f01c4360d6dc6c088ca71e6cb67e65b0f))
* **sdk:** atoms raise their errors, and organisms say what each means ([#839](https://github.com/dataquail/chernabog/issues/839)) ([94a4c11](https://github.com/dataquail/chernabog/commit/94a4c11e834071059fe5d17b178412aa8681a3b7))
* **sdk:** every block an atom, and documents say what each error means ([#841](https://github.com/dataquail/chernabog/issues/841)) ([3e51b07](https://github.com/dataquail/chernabog/commit/3e51b07c72bd043668f62fd93380ee8e103fb408))
* **sdk:** molecules named by package and major, with contract and body hashes in the plan ([#846](https://github.com/dataquail/chernabog/issues/846)) ([4026776](https://github.com/dataquail/chernabog/commit/4026776bf655f5c5875e62869b334b3fcd5f9f0f))
* **sdk:** molecules, the layer between atoms and organisms ([#838](https://github.com/dataquail/chernabog/issues/838)) ([e1e040e](https://github.com/dataquail/chernabog/commit/e1e040eba8f36a1cd4dce4e6d1a3259057138bb4))
* **sdk:** pr.merge says pending, and the review organisms park until CI settles ([#865](https://github.com/dataquail/chernabog/issues/865)) ([9eb85bc](https://github.com/dataquail/chernabog/commit/9eb85bc0ecc40d85e964dfb7c716fce5573a822d))
* **sdk:** read a molecule's remaining outcome without nesting under it ([#848](https://github.com/dataquail/chernabog/issues/848)) ([f7a0e50](https://github.com/dataquail/chernabog/commit/f7a0e50a16858898cc33f387ea04f74ef8eb051a))
* **sdk:** the implement organism parks on CI, and no block parks a document's run ([#855](https://github.com/dataquail/chernabog/issues/855)) ([3ba5a44](https://github.com/dataquail/chernabog/commit/3ba5a44eadbb5cc55752d5eaf54670bbdcd61f1c))


### Bug Fixes

* **sdk:** a park names its persona, and the review organisms' parks are never stranded ([#866](https://github.com/dataquail/chernabog/issues/866)) ([e0398df](https://github.com/dataquail/chernabog/commit/e0398dfe750d5adf5703270c59612cc840fb8d90))
* **sdk:** in-run waits stay inside a spoke's bound, and a document reads its parks back ([#862](https://github.com/dataquail/chernabog/issues/862)) ([7022a48](https://github.com/dataquail/chernabog/commit/7022a482a49c37e380e45eceefbaa7a02f8577b9))

## [0.8.0](https://github.com/dataquail/chernabog/compare/recipes-v0.7.0...recipes-v0.8.0) (2026-12-04)


### Features

* **recipes:** the author lands what the reviewer App approved ([#794](https://github.com/dataquail/chernabog/issues/794)) ([#802](https://github.com/dataquail/chernabog/issues/802)) ([78dd12d](https://github.com/dataquail/chernabog/commit/78dd12dce4ba624d9cf7079372bd6fad960ac0cf))
* **sdk:** the reviewer App reviews by its check, found by CI and its label ([#792](https://github.com/dataquail/chernabog/issues/792)) ([#800](https://github.com/dataquail/chernabog/issues/800)) ([85a94ba](https://github.com/dataquail/chernabog/commit/85a94bae34ac9fc88c141865b16cc7ea68021d48))


### Bug Fixes

* **recipes:** an epic reads its layers again when the review flow merged one it was landing ([#784](https://github.com/dataquail/chernabog/issues/784)) ([178a465](https://github.com/dataquail/chernabog/commit/178a4656b7f6841337bff12d2f9a1a1a0e849cda))

## [0.7.0](https://github.com/dataquail/chernabog/compare/recipes-v0.6.0...recipes-v0.7.0) (2026-11-29)


### ⚠ BREAKING CHANGES

* **sdk:** every park site records a phase of its own ([#600](https://github.com/dataquail/chernabog/issues/600))
* **sdk:** Events.baseCiCompleted is removed from @chernabog/sdk. A finished CI run routes as a ci-run item, which Events.ciRunCompleted (the epic) and Events.mergeCiCompleted (post-merge) declare. A repo's copied recipes move with chernabog recipes upgrade, which every repo already needs for the core 2.0.0 floor.
* **sdk:** a flow parks with Phases.park, not awaitSignal; Plan.awaitAnswer takes the spec; Plan.propose no longer records proposed; epic.park requires epic and progress; a binary refuses an SDK from before this release.

### Features

* **sdk:** a finished CI run wakes only what waits on it ([#555](https://github.com/dataquail/chernabog/issues/555)) ([c38058b](https://github.com/dataquail/chernabog/commit/c38058b9685e8fae0606580a770ab3c72fc757c5))
* **sdk:** a park is always a record ([#550](https://github.com/dataquail/chernabog/issues/550)) ([5411cca](https://github.com/dataquail/chernabog/commit/5411cca5b4b0940b8bb315f416509a1a525476ac))
* **sdk:** a pull request that changes a feature file is handed to a person ([#596](https://github.com/dataquail/chernabog/issues/596)) ([821dbd1](https://github.com/dataquail/chernabog/commit/821dbd12767745d2326209c09575f8993e9f47c4))
* **sdk:** an adopted pull request's wait for CI parks on the issue's record, and every CI park counts ciTimeout from `since` (audit W5) ([#542](https://github.com/dataquail/chernabog/issues/542)) ([841ae94](https://github.com/dataquail/chernabog/commit/841ae946f50f4205d3b7d71021686e452da5b936))
* **sdk:** an epic task's pending CI leaves its lane and the epic parks with it (audit W7, task CI) ([#543](https://github.com/dataquail/chernabog/issues/543)) ([db7a663](https://github.com/dataquail/chernabog/commit/db7a663d1e1d8755455de824ac6bcf04a004cf19))
* **sdk:** an epic's stack refresh parks on its pending CI and resumes from the epic's record ([#546](https://github.com/dataquail/chernabog/issues/546)) ([31bf391](https://github.com/dataquail/chernabog/commit/31bf391ef7c564879cb9f09ecab35d5b9c84c42e))
* **sdk:** every park site records a phase of its own ([#600](https://github.com/dataquail/chernabog/issues/600)) ([c706dc3](https://github.com/dataquail/chernabog/commit/c706dc3c98c681ee9635469a9720324198ee3c19))
* **sdk:** handing an item to a person records a with-person phase; the needs-human label is its projection ([#595](https://github.com/dataquail/chernabog/issues/595)) ([1206b32](https://github.com/dataquail/chernabog/commit/1206b32c5cd005666546251cc43015139bfa18b0))
* **sdk:** one projector writes the status labels from the ledger; no flow writes one directly ([#632](https://github.com/dataquail/chernabog/issues/632)) ([c05d742](https://github.com/dataquail/chernabog/commit/c05d742acbd231de3d4e54e2e0f6adb6b9b12af9))
* **sdk:** resolve-conflicts' wait for CI on its merge parks over the review phase and puts it back (audit W6) ([#541](https://github.com/dataquail/chernabog/issues/541)) ([e891a3f](https://github.com/dataquail/chernabog/commit/e891a3f3f42d76ff97637fd796c4717e370f2999))
* **sdk:** sources hold an item whose record has an unknown writer or an undeclared transition (ADR 21, decision 5) ([#548](https://github.com/dataquail/chernabog/issues/548)) ([78d8d0b](https://github.com/dataquail/chernabog/commit/78d8d0ba8115f95462204feb8e74f75eb0610681))


### Bug Fixes

* **sdk:** a merge held in a CI job is taken up again once the base is green, or its hold runs out ([#533](https://github.com/dataquail/chernabog/issues/533)) ([d2a239d](https://github.com/dataquail/chernabog/commit/d2a239dec1c352ce862e338ef62298ab1e576ced))
* **sdk:** a plan parked in a CI job is taken up again once a person answers it, or nobody does in time ([#532](https://github.com/dataquail/chernabog/issues/532)) ([5184586](https://github.com/dataquail/chernabog/commit/51845865e3b6fcc064b4380be501a5d6bc6e0c5c))
* **sdk:** an adopted draft parked in a CI job is taken up again once it is ready or its time is up ([#530](https://github.com/dataquail/chernabog/issues/530)) ([c345905](https://github.com/dataquail/chernabog/commit/c345905d7b2e8d81d91126b5313a5f3b3f7cdd40))
* **sdk:** an epic parked between rounds is taken up again only once a layer changes, from its record ([#536](https://github.com/dataquail/chernabog/issues/536)) ([0175a97](https://github.com/dataquail/chernabog/commit/0175a9796523665c5b29ade58c5c99a288664e8f))
* **sdk:** issue, plan and epic sources read with-person from the record, not the needs-human label ([#606](https://github.com/dataquail/chernabog/issues/606)) ([0428070](https://github.com/dataquail/chernabog/commit/042807057009f2038ee88b19881547d94d564fe1))
* **sdk:** post-merge knows a merge was watched by its watched record, not the comment marker ([#539](https://github.com/dataquail/chernabog/issues/539)) ([7c415c5](https://github.com/dataquail/chernabog/commit/7c415c5b1dc574c718399173bb97a343c646c09b))
* **sdk:** post-merge parks on a merge commit's pending push CI and resumes from its record ([#540](https://github.com/dataquail/chernabog/issues/540)) ([d61318e](https://github.com/dataquail/chernabog/commit/d61318ec9cbb616934dbdcab7d5b42f2197c8c43))
* **sdk:** pull request sources read with-person from the record, not the needs-human label ([#607](https://github.com/dataquail/chernabog/issues/607)) ([b9fe002](https://github.com/dataquail/chernabog/commit/b9fe002996f76e22991a463a5050e4f8971c16c2))
* **sdk:** take a parked plan up the same way in the recipe and the document ([#740](https://github.com/dataquail/chernabog/issues/740)) ([f959350](https://github.com/dataquail/chernabog/commit/f959350122c2b28dc85f213cd8180bdc21adf3c2)), closes [#710](https://github.com/dataquail/chernabog/issues/710)

## [0.6.0](https://github.com/dataquail/chernabog/compare/recipes-v0.5.0...recipes-v0.6.0) (2026-11-16)


### Features

* **recipes:** address-review ends a CI job on its fix's pending CI and resumes from the record ([#516](https://github.com/dataquail/chernabog/issues/516)) ([0977189](https://github.com/dataquail/chernabog/commit/097718933d92706cb1f8b6b541c0750722a89dcd))
* **recipes:** implement ends a CI job on pending CI and resumes from the issue's record ([#515](https://github.com/dataquail/chernabog/issues/515)) ([0f21f25](https://github.com/dataquail/chernabog/commit/0f21f254bb78b425640c8f5abad4b988a7ef4980))

## [0.5.0](https://github.com/dataquail/chernabog/compare/recipes-v0.4.1...recipes-v0.5.0) (2026-11-10)


### Features

* **sdk:** flows declare the GitHub events that wake them, and a workflow's on: block is built from them ([#466](https://github.com/dataquail/chernabog/issues/466)) ([04948af](https://github.com/dataquail/chernabog/commit/04948af6f4cfb91edf78ac10166612c42de730c0))
* **sdk:** run the review loop on recorded phases ([#454](https://github.com/dataquail/chernabog/issues/454)) ([561f1d5](https://github.com/dataquail/chernabog/commit/561f1d5324fc50519473a84398c80cf9b90d677d))

## [0.4.1](https://github.com/dataquail/chernabog/compare/recipes-v0.4.0...recipes-v0.4.1) (2026-11-08)


### Bug Fixes

* **recipes:** support @chernabog/sdk 0.11 ([#438](https://github.com/dataquail/chernabog/issues/438)) ([d2e58f1](https://github.com/dataquail/chernabog/commit/d2e58f129bdf1f9a4a649944b358905fdc6bdd50))

## [0.4.0](https://github.com/dataquail/chernabog/compare/recipes-v0.3.0...recipes-v0.4.0) (2026-11-04)


### Features

* **runs:** steps' ends and outcomes, a flow's lanes, and run log lines tagged with their step ([#351](https://github.com/dataquail/chernabog/issues/351)) ([871584c](https://github.com/dataquail/chernabog/commit/871584c555c2674a5c7b5afe2c82795516a032ef))


### Bug Fixes

* **recipes:** an epic task whose layer below merges as its pull request opens goes onto the branch that layer merged into ([#345](https://github.com/dataquail/chernabog/issues/345)) ([81db861](https://github.com/dataquail/chernabog/commit/81db861597a67f2b7d2887624bedcf1dbadc3866))
* **recipes:** resolve-conflicts records a squash-merged layer below before merging its base ([#347](https://github.com/dataquail/chernabog/issues/347)) ([94b5d7d](https://github.com/dataquail/chernabog/commit/94b5d7d2793797442d2fa46f792d71e449600101))

## [0.3.0](https://github.com/dataquail/chernabog/compare/recipes-v0.2.1...recipes-v0.3.0) (2026-11-01)


### Features

* a post-merge recipe watches CI on a merged pull request's merge commit, and files a follow-up issue when it's red ([#196](https://github.com/dataquail/chernabog/issues/196)) ([9ff6f8a](https://github.com/dataquail/chernabog/commit/9ff6f8a16a548dec50f4d190b3314df187f24738))
* hold an approved merge while CI on the base branch is red, rather than handing the pull request to a person ([#292](https://github.com/dataquail/chernabog/issues/292)) ([0ec429b](https://github.com/dataquail/chernabog/commit/0ec429b4ababedae53b6ee0ba4a0546a0e0cfe8a))


### Bug Fixes

* **recipes:** a re-review requests changes only for a blocking finding, and fixes keep the pull request's description current ([#337](https://github.com/dataquail/chernabog/issues/337)) ([c545d57](https://github.com/dataquail/chernabog/commit/c545d571df549c91806f00882e66086f2c5b8e36))
* **recipes:** address-review and resolve-conflicts own the pull request they push to, so they never push to its branch at once ([#200](https://github.com/dataquail/chernabog/issues/200)) ([2ca2dc5](https://github.com/dataquail/chernabog/commit/2ca2dc5045c5f8d507489fdc9f2f563cde81da17))
* the pre-commit hook runs the fast checks, not the tests, so an agent's commit lands before it answers ([#199](https://github.com/dataquail/chernabog/issues/199)) ([e4b56a8](https://github.com/dataquail/chernabog/commit/e4b56a89d13f29e4e9765a632a4ecd52979c8d3f)), closes [#198](https://github.com/dataquail/chernabog/issues/198)

## [0.2.1](https://github.com/dataquail/chernabog/compare/recipes-v0.2.0...recipes-v0.2.1) (2026-10-30)


### Bug Fixes

* **recipes:** a repo that checks its titles gets conventional commits, and CI fixes edit a failing title ([#247](https://github.com/dataquail/chernabog/issues/247)) ([6e7c51a](https://github.com/dataquail/chernabog/commit/6e7c51a9daf3aad93ea7dc3a66c8ddcf868ed7de))
* **recipes:** an epic task whose layer below merges mid-task opens on the branch that layer merged into ([#265](https://github.com/dataquail/chernabog/issues/265)) ([114033d](https://github.com/dataquail/chernabog/commit/114033db536953a9c8a399bc13e0ef31c2aa684b))

## [0.2.0](https://github.com/dataquail/chernabog/compare/recipes-v0.1.0...recipes-v0.2.0) (2026-10-30)


### ⚠ BREAKING CHANGES

* @chernabog/core is the binary's contract with every repo's flows, and each repo runs the @chernabog/sdk it pins ([#167](https://github.com/dataquail/chernabog/issues/167))

### Features

* @chernabog/core is the binary's contract with every repo's flows, and each repo runs the @chernabog/sdk it pins ([#167](https://github.com/dataquail/chernabog/issues/167)) ([4c9db37](https://github.com/dataquail/chernabog/commit/4c9db376061ce357cd9ceddfd367aa94210bfa07))
* flows declare their own settings, and core's settings are only the engine's ([#214](https://github.com/dataquail/chernabog/issues/214)) ([0037fdd](https://github.com/dataquail/chernabog/commit/0037fddf168d4144a716e301979637d13b1537e7))
* implement adopts an open pull request that already closes its issue, instead of implementing it again ([#191](https://github.com/dataquail/chernabog/issues/191)) ([425803c](https://github.com/dataquail/chernabog/commit/425803c5d190cef04eddc0bba7f5df8af680846a))
* Implement and Hybrid blocks take a base branch per item, not only repo.baseBranch ([#168](https://github.com/dataquail/chernabog/issues/168)) ([1f716ea](https://github.com/dataquail/chernabog/commit/1f716eabe15863f27173ca083a54fed355080c1e))
* **recipes:** an epic recipe that implements an epic's tasks as stacked pull requests ([#193](https://github.com/dataquail/chernabog/issues/193)) ([0fe6ebd](https://github.com/dataquail/chernabog/commit/0fe6ebd023a2ef5e0fa87b9a4209222ece449ca7))
* **recipes:** an epic with ship set lands its layers, bottom to top, once each is approved ([#220](https://github.com/dataquail/chernabog/issues/220)) ([e614164](https://github.com/dataquail/chernabog/commit/e614164a5bbbac95175d439e97dabdb0f1b93a9e))
* **recipes:** an epic's tasks implemented at once is its atOnce setting ([#221](https://github.com/dataquail/chernabog/issues/221)) ([9a8f1f2](https://github.com/dataquail/chernabog/commit/9a8f1f21a9da0ca2a68005674e8bb75556c42ba0))
* **recipes:** the epic run carries a lower layer's change up its stack ([#197](https://github.com/dataquail/chernabog/issues/197)) ([d528b27](https://github.com/dataquail/chernabog/commit/d528b278b6bcc026851cf18f9eb9fd7a95590e8d))
* routing is the flow's decision, not the engine's ([#215](https://github.com/dataquail/chernabog/issues/215)) ([805af1a](https://github.com/dataquail/chernabog/commit/805af1afb5cccbd2aacfad998771aa3d032bf7cc)), closes [#204](https://github.com/dataquail/chernabog/issues/204)
* runs whose issue or pull request goes away end as superseded (flows' stillValid, checked by the daemon) ([#160](https://github.com/dataquail/chernabog/issues/160)) ([c0bbcfb](https://github.com/dataquail/chernabog/commit/c0bbcfbcd76c5f7c1a85c15bc95b0a8e755fd858))
* **sdk:** implement holds a blocked issue, and leaves an epic run's tasks to it ([#188](https://github.com/dataquail/chernabog/issues/188)) ([4f66c12](https://github.com/dataquail/chernabog/commit/4f66c121764859caa0b31a893f09d05bdd0379b2)), closes [#177](https://github.com/dataquail/chernabog/issues/177)
* the config branch is GitHub's default, and a flow's work targets its own base ([#216](https://github.com/dataquail/chernabog/issues/216)) ([4a4ffd5](https://github.com/dataquail/chernabog/commit/4a4ffd5c0bb81aa58c232c339f07827d006258be))


### Bug Fixes

* **recipes:** an approved layer of a stack waits for the layer below, rather than going to a person ([#219](https://github.com/dataquail/chernabog/issues/219)) ([4f450ab](https://github.com/dataquail/chernabog/commit/4f450ab73f79751a630e7c30ecd0594c0726519b))
* review, address-review and merge treat a pull request stacked on another branch as a layer ([#185](https://github.com/dataquail/chernabog/issues/185)) ([9b834b8](https://github.com/dataquail/chernabog/commit/9b834b8e06b5c52a76de925183a106fbea643c82))

## 0.1.0 (2026-10-28)


### Features

* **recipes:** recipes as packages: @chernabog/recipes on its own cadence, company recipe packages, and flows that import a recipe ([#130](https://github.com/dataquail/chernabog/issues/130)) ([1d076c5](https://github.com/dataquail/chernabog/commit/1d076c5087bc48f18d91604878369354a1e21711))

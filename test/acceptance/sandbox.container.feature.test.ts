// A sandboxed session's spec (test/features/sandbox.feature) on the container
// driver: the real CLI and daemon, with the repo's sessions in a real Docker
// or Podman container (test/features/drivers/container.ts). It needs that
// runtime installed and running, so it runs only when a person, or the CI
// job that runs it on Linux with Docker (#727), names it:
//
//   CHERNABOG_FEATURES_CONTAINER=docker \
//   bun test test/acceptance/sandbox.container.feature.test.ts
//
// Unconfigured, it registers one skipped test that says so; named and not
// there, it fails. It has no timings entry until CI runs it.

import { test } from "bun:test";
import * as Effect from "effect/Effect";

import { effect } from "../effect-test.ts";
import { configuredBy, container, HOW_TO_RUN } from "../features/drivers/container.ts";
import { feature, ScenarioFailed } from "../features/runner.ts";
import { sandboxSteps } from "../features/steps/sandbox.ts";
import { namedRuntime, runtimeReachable, whichRuntime } from "./container-machine.ts";

const configured = configuredBy(namedRuntime(), whichRuntime, runtimeReachable);

switch (configured.kind) {
  case "configured":
    feature("sandbox", container(configured.config), sandboxSteps);
    break;
  case "misconfigured":
    effect("a sandboxed session in a real container", () =>
      Effect.fail(new ScenarioFailed({ message: configured.why })),
    );
    break;
  case "unconfigured":
    test.skip(`a sandboxed session in a real container: run ${HOW_TO_RUN}`, () => {});
    break;
}

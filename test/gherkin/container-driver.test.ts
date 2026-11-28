// What the container driver decides before it runs anything
// (test/features/drivers/container.ts): whether it's configured, and why it
// can't run when it's asked to and can't.

import { describe, expect, test } from "bun:test";
import * as Option from "effect/Option";

import { type Configured, configuredBy } from "../features/drivers/container.ts";

// Why the configuration can't run, when it can't.
const whyOf = (configured: Configured) => {
  switch (configured.kind) {
    case "misconfigured":
      return configured.why;
    case "configured":
    case "unconfigured":
      return "";
  }
};

const onPath = (path: string) => () => Option.some(path);
const nowhere = () => Option.none<string>();
const up = () => true;
const down = () => false;

describe("the container driver's configuration", () => {
  test("is none when no runtime is named", () => {
    expect(configuredBy(Option.none(), onPath("/usr/bin/docker"), up)).toEqual({
      kind: "unconfigured",
    });
  });

  test("names the runtime and where its CLI is", () => {
    expect(configuredBy(Option.some("docker"), onPath("/usr/bin/docker"), up)).toEqual({
      kind: "configured",
      config: { runtime: "docker", path: "/usr/bin/docker" },
    });
    expect(configuredBy(Option.some(" podman "), onPath("/usr/bin/podman"), up)).toEqual({
      kind: "configured",
      config: { runtime: "podman", path: "/usr/bin/podman" },
    });
  });

  test("fails, never skips, a runtime it can't run on", () => {
    expect(whyOf(configuredBy(Option.some("lxc"), onPath("/usr/bin/lxc"), up))).toContain(
      "must be docker or podman",
    );
    expect(configuredBy(Option.some("docker"), nowhere, up)).toEqual({
      kind: "misconfigured",
      why: "CHERNABOG_FEATURES_CONTAINER is docker, which isn't on PATH",
    });
    expect(whyOf(configuredBy(Option.some("docker"), onPath("/usr/bin/docker"), down))).toContain(
      "`docker info` failed",
    );
  });
});

// The organisms @chernabog/recipes ships (ADR 25), compiled to
// test/compiled-organisms/ as a repo's .chernabog/flows/ holds them once
// `recipes compile` ran (`bun run gen:organisms` writes them), and loaded as
// ordinary flow files. A test module imports one directly; these load one
// by name.

import type { Compose, Flow } from "@chernabog/sdk";
import * as Effect from "effect/Effect";

// The organism `name`, loaded: its flow, and the plan it compiled from.
export const organism = (name: string) =>
  Effect.promise(
    (): Promise<{ readonly default: Flow; readonly plan: Compose.FlowPlan }> =>
      import(`./compiled-organisms/${name}.ts`),
  );

// The organism `name`'s flow.
export const organismFlow = (name: string) =>
  Effect.map(organism(name), (loaded) => loaded.default);

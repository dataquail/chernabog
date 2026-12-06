// What a block's step names carry after `#` (block.ts's stepIdOf): a scope,
// a lane, or both, so two lanes answering one review name their steps apart.
import { expect, test } from "bun:test";
import * as Option from "effect/Option";

import { givenScope, LaneId, stepIdOf, StepScope } from "../packages/sdk/src/block.ts";

test("a scope, a lane, or both, so lanes that share a scope don't share a step", () => {
  const review = StepScope("review-2");

  expect(stepIdOf()).toEqual(Option.none());
  expect(stepIdOf(review)).toEqual(Option.some("review-2"));
  expect(stepIdOf(review, LaneId("task-1"))).not.toEqual(stepIdOf(review, LaneId("task-2")));
});

test("no scope from what a park restores of one it didn't carry", () => {
  // @ts-expect-error -- as a park that carried no scope restores it at run time: an empty record.
  expect(givenScope({})).toEqual(Option.none());
});

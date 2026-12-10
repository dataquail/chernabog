// The disk a file or folder holds, as `du` measures it, which the sweeps of
// finished work report (#926).

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { Exec } from "../../../../platform/exec.ts";

// What `du -sk` printed, in kilobytes; 0 for output that isn't a size.
const kilobytesIn = (output: string) =>
  Option.getOrElse(
    Option.filter(Option.some(Number.parseInt(output.trim(), 10)), Number.isFinite),
    () => 0,
  );

// In bytes; 0 when it can't be told.
export const diskUsage = (path: string) =>
  Exec.use((exec) => exec.run("du", ["-sk", path])).pipe(
    Effect.map((result) => kilobytesIn(result.stdout) * 1024),
    Effect.orElseSucceed(() => 0),
  );

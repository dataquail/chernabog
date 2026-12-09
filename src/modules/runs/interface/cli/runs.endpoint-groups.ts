// The runs module's CLI endpoints, which the CLI's root registers as its
// subcommands (docs/adr/0014-inbound-adapters-live-in-their-module.md).

import { gcEndpoint } from "./gc.endpoint.ts";
import { logsEndpoint } from "./logs.endpoint.ts";

export const runsEndpoints = {
  gc: gcEndpoint,
  logs: logsEndpoint,
};

// Following a run's log until it finishes, which `run` does in the CLI's root
// after the daemon starts one.
export { followRunLog } from "./run-log.output.ts";

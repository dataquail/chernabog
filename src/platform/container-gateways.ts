// The addresses beside loopback that a container runtime's host gateway
// reaches on this machine, for the hub's session API to bind as well (ADR 24,
// "The listener"). On macOS, Docker Desktop and `podman machine` forward
// host.docker.internal and host.containers.internal to the host's loopback,
// so there are none. On Linux, Docker's `host-gateway` is the docker0
// bridge's address, and rootful Podman's is its bridge's (podman0, or
// cni-podman0 before netavark): each bridge that exists gives its IPv4
// address, never every interface. Rootless Podman's host gateway depends on
// its network mode, and is #717's to settle.
//
// A bridge with no container attached is down, and os.networkInterfaces()
// leaves out an interface that isn't up and running, so a hub that starts
// before any container would find no bridge there (#727). Its address is
// still assigned, and binding it works while it's down, so each bridge's
// addresses are also read with `ip`, which lists them whatever the state.

import { execFileSync } from "node:child_process";
import { networkInterfaces } from "node:os";

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

export const CONTAINER_BRIDGES: ReadonlyArray<string> = ["docker0", "podman0", "cni-podman0"];

// What the gateways are read from: each interface's addresses, by name, as
// os.networkInterfaces() lists them.
export type Interfaces = Readonly<
  Partial<
    Record<
      string,
      ReadonlyArray<{
        readonly address: string;
        readonly family: string;
        readonly internal: boolean;
      }>
    >
  >
>;

// A bridge's IPv4 addresses whatever its state, or none when it isn't there
// or they can't be read.
export type BridgeAddresses = (bridge: string) => ReadonlyArray<string>;

// The IPv4 addresses in `ip -4 -o addr show dev <bridge>`, one line each:
// `16: docker0    inet 172.17.0.1/16 brd 172.17.255.255 scope global docker0 …`.
export const parseIpAddresses = (output: string): ReadonlyArray<string> =>
  output
    .split("\n")
    .flatMap((line) =>
      Array.from(line.matchAll(/\binet (\d+\.\d+\.\d+\.\d+)\//g), (match) => match[1]),
    )
    .filter(Predicate.isString);

// No `ip` on this machine, or no such bridge, is none.
const ipAddresses: BridgeAddresses = (bridge) =>
  Effect.runSync(
    Effect.try(() =>
      execFileSync("ip", ["-4", "-o", "addr", "show", "dev", bridge], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 2_000,
      }),
    ).pipe(
      Effect.map(parseIpAddresses),
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
    ),
  );

export const containerGateways = (
  platform: string = process.platform,
  interfaces: Interfaces = networkInterfaces(),
  addressesOf: BridgeAddresses = ipAddresses,
): ReadonlyArray<string> => {
  if (platform !== "linux") {
    return [];
  }

  const gateways = CONTAINER_BRIDGES.flatMap((bridge) => [
    ...Option.getOrElse(Option.fromUndefinedOr(interfaces[bridge]), () => [])
      .filter((address) => address.family === "IPv4" && !address.internal)
      .map((address) => address.address),
    ...addressesOf(bridge),
  ]);

  return [...new Set(gateways)];
};

import { describe, expect, test } from "bun:test";
import * as Option from "effect/Option";

import { containerGateways, parseIpAddresses } from "./container-gateways.ts";

const address = (family: string, at: string, internal = false) => ({
  address: at,
  family,
  internal,
});

const interfaces = {
  lo: [address("IPv4", "127.0.0.1", true)],
  eth0: [address("IPv4", "192.168.1.20")],
  docker0: [address("IPv4", "172.17.0.1"), address("IPv6", "fe80::1")],
  podman0: [address("IPv4", "10.88.0.1")],
};

const noIp = () => [];

// What ip lists: docker0's address alone.
const dockerIp = (bridge: string): ReadonlyArray<string> =>
  Option.match(
    Option.liftPredicate(bridge, (name) => name === "docker0"),
    {
      onNone: () => [],
      onSome: () => ["172.17.0.1"],
    },
  );

describe("containerGateways", () => {
  test("on Linux, the IPv4 address of each container bridge, and never another interface", () => {
    expect(containerGateways("linux", interfaces, noIp)).toEqual(["172.17.0.1", "10.88.0.1"]);
  });

  test("none on Linux without a bridge, nor on macOS, whose runtimes reach loopback", () => {
    expect(containerGateways("linux", { lo: interfaces.lo, eth0: interfaces.eth0 }, noIp)).toEqual(
      [],
    );
    expect(containerGateways("darwin", interfaces, () => ["172.17.0.1"])).toEqual([]);
  });

  test("a bridge that is down, which os.networkInterfaces() leaves out, from what ip lists", () => {
    const down = { lo: interfaces.lo, eth0: interfaces.eth0 };

    expect(containerGateways("linux", down, dockerIp)).toEqual(["172.17.0.1"]);
  });

  test("a bridge both list is one gateway", () => {
    expect(containerGateways("linux", interfaces, dockerIp)).toEqual(["172.17.0.1", "10.88.0.1"]);
  });
});

describe("parseIpAddresses", () => {
  test("each IPv4 address ip -4 -o addr show lists, and nothing from an empty answer", () => {
    expect(
      parseIpAddresses(
        [
          "16: docker0    inet 172.17.0.1/16 brd 172.17.255.255 scope global docker0\\       valid_lft forever preferred_lft forever",
          "16: docker0    inet 172.18.0.1/16 scope global docker0\\       valid_lft forever preferred_lft forever",
          "",
        ].join("\n"),
      ),
    ).toEqual(["172.17.0.1", "172.18.0.1"]);
    expect(parseIpAddresses("")).toEqual([]);
  });
});

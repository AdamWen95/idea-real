import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { SandboxRequest } from "../shared/sandbox.js";
import { sandboxFixtures } from "../shared/sandbox-fixtures.js";
import { sandboxArgs, DEFAULT_LIMITS } from "../server/sandbox/config.js";
import { OutputProtocol, decodeFrame } from "../server/sandbox/protocol.js";
import { dockerEnv } from "../server/sandbox/docker.js";
test("sandbox request bounds code, samples and data; CLI has no mounts, credentials or elevated capabilities", () => {
  const input = SandboxRequest.parse(sandboxFixtures[0].input);
  assert.equal(input.times.length, 4);
  assert.throws(() =>
    SandboxRequest.parse({ ...input, source: "x".repeat(64001) }),
  );
  assert.throws(() =>
    SandboxRequest.parse({ ...input, times: Array(17).fill(0) }),
  );
  assert.throws(() =>
    SandboxRequest.parse({ ...input, command: "arbitrary shell" }),
  );
  const args = sandboxArgs(
    { context: "desktop-linux", imageId: "sha256:" + "a".repeat(64) } as any,
    "owned",
    "workspace",
    "run",
  );
  assert.ok(args.includes("none"));
  assert.ok(args.includes("--read-only"));
  assert.ok(args.includes("no-new-privileges"));
  assert.ok(args.includes("ALL"));
  assert.ok(!args.includes("--privileged"));
  assert.ok(!args.includes("--mount"));
  assert.ok(!args.includes("--volume"));
  assert.equal(args.at(-1), "sha256:" + "a".repeat(64));
  process.env.IDEAREEL_SYNTHETIC_SECRET = "never-forward";
  assert.equal(dockerEnv().IDEAREEL_SYNTHETIC_SECRET, undefined);
  delete process.env.IDEAREEL_SYNTHETIC_SECRET;
  assert.equal(DEFAULT_LIMITS.memoryMB, 4096);
});
test("only expected PNG frames are accepted; path and symlink-shaped outputs cannot select a host destination", async () => {
  const raw = await sharp({
    create: { width: 960, height: 540, channels: 3, background: "#123456" },
  })
    .png()
    .toBuffer();
  const frame = {
    type: "frame",
    index: 0,
    time: 2,
    png: raw.toString("base64"),
    sha256: createHash("sha256").update(raw).digest("hex"),
  };
  assert.equal((await decodeFrame(frame, [2])).time, 2);
  await assert.rejects(decodeFrame({ ...frame, name: "../../secret" }, [2]));
  await assert.rejects(decodeFrame({ ...frame, symlink: "/etc/passwd" }, [2]));
  await assert.rejects(decodeFrame({ ...frame, time: 3 }, [2]));
  await assert.rejects(decodeFrame({ ...frame, sha256: "a".repeat(64) }, [2]));
  const protocol = new OutputProtocol([2], () => {});
  assert.throws(() => protocol.accept(JSON.stringify(frame)), /沙箱/);
  assert.throws(
    () => protocol.accept(JSON.stringify({ type: "file", path: "../../" })),
    /沙箱/,
  );
});
test("custom seccomp keeps default deny and changes only Chromium namespace chroot availability", () => {
  const upstream = JSON.parse(
      readFileSync("sandbox/seccomp-upstream.json", "utf8"),
    ),
    current = JSON.parse(readFileSync("sandbox/seccomp.json", "utf8"));
  assert.equal(current.defaultAction, "SCMP_ACT_ERRNO");
  assert.deepEqual(current.syscalls.slice(0, -1), upstream.syscalls);
  assert.deepEqual(current.syscalls.at(-1).names, ["chroot"]);
});

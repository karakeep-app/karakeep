import { EventEmitter } from "node:events";
import { setImmediate } from "node:timers/promises";
import type { CDPSession, Page } from "patchright";
import { expect, it, vi } from "vitest";

import { installAutoconsent, loadAutoconsent } from "./autoconsent";

vi.mock("@karakeep/shared/config", () => ({
  default: { crawler: { enableAutoconsent: true } },
}));

// Control the order of navigation and close events across a frame's process
// swap. The crawler end-to-end tests exercise the actual consent rules.
async function setupFrame() {
  loadAutoconsent();
  const frame = { isDetached: () => false };
  const child = Object.assign(new EventEmitter(), {
    send: vi.fn(async () => ({
      frameTree: { frame: { id: "child" } },
      result: {},
    })),
    detach: vi.fn(async () => undefined),
  });
  const newCDPSession = vi
    .fn()
    .mockResolvedValueOnce(child)
    .mockRejectedValue(new Error("No separate target"));
  const page = Object.assign(new EventEmitter(), {
    context: () => ({ newCDPSession }),
    mainFrame: () => ({}),
    isClosed: () => false,
  });
  const root = Object.assign(new EventEmitter(), {
    send: async () => undefined,
  });
  await installAutoconsent(
    page as unknown as Page,
    root as unknown as CDPSession,
    "test",
  );
  const navigate = async () => {
    page.emit("framenavigated", frame);
    await setImmediate();
  };
  return { child, navigate, newCDPSession };
}

it("checks for a replacement target when the previous session closes after navigation", async () => {
  const { child, navigate, newCDPSession } = await setupFrame();
  await navigate();
  await navigate();
  expect(newCDPSession).toHaveBeenCalledTimes(1);
  child.emit("close");
  expect(newCDPSession).toHaveBeenCalledTimes(2);
});

it("allows a new attachment after setup fails without a close event", async () => {
  const { child, navigate, newCDPSession } = await setupFrame();
  child.send.mockRejectedValueOnce(new Error("Target closed during setup"));
  await navigate();
  expect(child.detach).toHaveBeenCalledOnce();
  await navigate();
  expect(newCDPSession).toHaveBeenCalledTimes(2);
  child.emit("close");
  expect(newCDPSession).toHaveBeenCalledTimes(2);
});

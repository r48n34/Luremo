import { expect, test } from "bun:test";
import { createVolumeControl, type OutputVolume } from "../src/lib/pillVolume";

test("volume drags combine with mute without stale reads or overlapping writes", async () => {
  const requests: Partial<OutputVolume>[] = [];
  const applied: (OutputVolume | null)[] = [];
  const update = createVolumeControl(
    async (change) => {
      requests.push(change);
      return [change.level ?? 80, change.muted ?? false];
    },
    (value) => applied.push(value),
  );
  const reading = update();
  void update({ level: 30 });
  void update({ level: 0 });
  void update({ muted: true });
  void update();
  await reading;
  expect(requests).toEqual([{}, { level: 0, muted: true }]);
  expect(applied).toEqual([{ level: 0, muted: true }]);
});

test("volume control recovers when an audio device becomes available", async () => {
  const applied: (OutputVolume | null)[] = [];
  const update = createVolumeControl(
    async () => {
      if (!applied.length) throw new Error("No output");
      return [42, false];
    },
    (value) => applied.push(value),
  );
  await update();
  await update();
  expect(applied).toEqual([null, { level: 42, muted: false }]);
});

import { expect, test } from "bun:test";
import {
  DEFAULT_RECORDING_SETTINGS,
  buildRecordingFileStem,
  buildWavHeader,
  bytesToBase64,
  concatUint8Arrays,
  formatRecordingClock,
  getSupportedRecordingFormats,
  interleaveFloat32ToInt16Pcm,
  isLosslessRecordingFormat,
  normalizeRecordingSettings,
  resolveSupportedMimeType,
} from "../src/lib/audioRecorder";

test("buildWavHeader encodes valid 44-byte RIFF/WAVE PCM metadata", () => {
  const header = buildWavHeader(96000, 48000, 2, 16);
  expect(header.byteLength).toBe(44);
  const view = new DataView(header.buffer);
  const ascii = (start: number, end: number) =>
    String.fromCharCode(...header.subarray(start, end));

  expect(ascii(0, 4)).toBe("RIFF");
  expect(view.getUint32(4, true)).toBe(96036);
  expect(ascii(8, 12)).toBe("WAVE");
  expect(ascii(12, 16)).toBe("fmt ");
  expect(view.getUint32(16, true)).toBe(16);
  expect(view.getUint16(20, true)).toBe(1);
  expect(view.getUint16(22, true)).toBe(2);
  expect(view.getUint32(24, true)).toBe(48000);
  expect(view.getUint32(28, true)).toBe(192000);
  expect(view.getUint16(32, true)).toBe(4);
  expect(view.getUint16(34, true)).toBe(16);
  expect(ascii(36, 40)).toBe("data");
  expect(view.getUint32(40, true)).toBe(96000);
});

test("interleaveFloat32ToInt16Pcm clamps and interleaves stereo channels", () => {
  const left = new Float32Array([-2.0, 0.0, 1.5]);
  const right = new Float32Array([0.5, -0.5, 0.0]);
  const pcm = interleaveFloat32ToInt16Pcm([left, right]);
  expect(pcm.byteLength).toBe(12);

  const view = new DataView(pcm.buffer);
  expect(view.getInt16(0, true)).toBe(-32768);
  expect(view.getInt16(2, true)).toBe(16384);
  expect(view.getInt16(4, true)).toBe(0);
  expect(view.getInt16(6, true)).toBe(-16384);
  expect(view.getInt16(8, true)).toBe(32767);
  expect(view.getInt16(10, true)).toBe(0);
});

test("concatUint8Arrays and bytesToBase64 round-trip cleanly", () => {
  const merged = concatUint8Arrays([
    new Uint8Array([72, 101]),
    new Uint8Array([108, 108, 111]),
  ]);
  expect(Array.from(merged)).toEqual([72, 101, 108, 108, 111]);
  expect(bytesToBase64(merged)).toBe("SGVsbG8=");
});

test("buildRecordingFileStem sanitizes invalid filename characters", () => {
  const date = new Date(2026, 11, 23, 15, 8, 5);
  expect(buildRecordingFileStem("Meeting: Q4/Notes*", date)).toBe(
    "Meeting- Q4-Notes-_2026-12-23_15-08-05",
  );
  expect(buildRecordingFileStem("   ...  ", date)).toBe(
    "Recording_2026-12-23_15-08-05",
  );
});

test("formatRecordingClock handles sub-second, minute, and hour values", () => {
  expect(formatRecordingClock(-500)).toBe("00:00");
  expect(formatRecordingClock(950)).toBe("00:00");
  expect(formatRecordingClock(65_400)).toBe("01:05");
  expect(formatRecordingClock(3_661_000)).toBe("01:01:01");
});

test("resolveSupportedMimeType and getSupportedRecordingFormats detect capabilities", () => {
  const fakeSupport = (mime: string) =>
    mime === "audio/webm;codecs=opus" || mime === "audio/mp4";
  expect(resolveSupportedMimeType("wav", fakeSupport)).toBe("audio/wav");
  expect(resolveSupportedMimeType("webm", fakeSupport)).toBe("audio/webm;codecs=opus");
  expect(resolveSupportedMimeType("ogg", fakeSupport)).toBeNull();
  expect(resolveSupportedMimeType("m4a", fakeSupport)).toBe("audio/mp4");

  expect(getSupportedRecordingFormats(fakeSupport)).toEqual({
    wav: "audio/wav",
    webm: "audio/webm;codecs=opus",
    ogg: null,
    m4a: "audio/mp4",
  });
  expect(isLosslessRecordingFormat("wav")).toBe(true);
  expect(isLosslessRecordingFormat("webm")).toBe(false);
});

test("normalizeRecordingSettings sanitizes invalid persisted values", () => {
  expect(normalizeRecordingSettings(null)).toEqual(DEFAULT_RECORDING_SETTINGS);
  expect(
    normalizeRecordingSettings({
      format: "invalid" as never,
      sampleRate: 22050 as never,
      channels: 4 as never,
      bitrateKbps: 999,
      deviceId: "mic-1",
      filePrefix: "Memo",
      echoCancellation: false,
    }),
  ).toEqual({
    ...DEFAULT_RECORDING_SETTINGS,
    bitrateKbps: 256,
    deviceId: "mic-1",
    filePrefix: "Memo",
    echoCancellation: false,
  });
});

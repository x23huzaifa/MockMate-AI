/**
 * Tests for answer clip storage (server/lib/answerAudio.ts).
 * Uses a fresh temp folder per test — real files, real disk, no mocks.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  ANSWER_CLIP_MAX_BYTES,
  audioTypeFromMime,
  clipPath,
  deleteClip,
  deleteSessionClips,
  deleteUserClips,
  detectAudioType,
  findClip,
  listClips,
  parseAnswerIndex,
  parsePositiveInt,
  saveClip,
} from "./answerAudio.js";

/** Tiny fake clips: the right magic bytes followed by filler. */
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(60, 1)]);
const OGG = Buffer.concat([Buffer.from("OggS"), Buffer.alloc(60, 2)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypM4A "), Buffer.alloc(60, 3)]);

let root = "";
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "mm-answers-"));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("type checks", () => {
  it("maps allowed MIME types (with codecs) and rejects the rest", () => {
    expect(audioTypeFromMime("audio/webm;codecs=opus")).toBe("webm");
    expect(audioTypeFromMime("AUDIO/OGG")).toBe("ogg");
    expect(audioTypeFromMime("audio/mp4")).toBe("mp4");
    expect(audioTypeFromMime("audio/wav")).toBeNull();
    expect(audioTypeFromMime("video/webm")).toBeNull();
    expect(audioTypeFromMime(undefined)).toBeNull();
  });
  it("detects containers by magic bytes", () => {
    expect(detectAudioType(WEBM)).toBe("webm");
    expect(detectAudioType(OGG)).toBe("ogg");
    expect(detectAudioType(MP4)).toBe("mp4");
    expect(detectAudioType(Buffer.from("%PDF-1.7 not audio"))).toBeNull();
    expect(detectAudioType(Buffer.alloc(3))).toBeNull();
  });
});

describe("id parsing (no traversal)", () => {
  it("accepts only plain positive integers", () => {
    expect(parsePositiveInt("12")).toBe(12);
    for (const bad of ["0", "-1", "1.5", "..", "../1", "1e3", " 1", "01", "", undefined]) {
      expect(parsePositiveInt(bad)).toBeNull();
    }
  });
  it("accepts answer indexes 0..39 only", () => {
    expect(parseAnswerIndex("0")).toBe(0);
    expect(parseAnswerIndex("39")).toBe(39);
    for (const bad of ["40", "-1", "00", "1.0", "..", "%2e%2e", "a"]) {
      expect(parseAnswerIndex(bad)).toBeNull();
    }
  });
  it("clipPath stays inside the root and rejects bad numbers", () => {
    expect(clipPath(root, 3, 7, 2, "webm")).toBe(path.join(root, "3", "7", "2.webm"));
    expect(() => clipPath(root, 3, 7, 40, "webm")).toThrow();
    expect(() => clipPath(root, -1, 7, 0, "webm")).toThrow();
    expect(() => clipPath(root, 3, NaN, 0, "webm")).toThrow();
  });
});

describe("save / list / find / delete", () => {
  it("saves, lists and finds a clip", async () => {
    const r = await saveClip(root, 1, 5, 2, "audio/webm", WEBM);
    expect(r).toEqual({ ok: true, type: "webm", bytes: WEBM.length });
    expect(await listClips(root, 1, 5)).toEqual([2]);
    const found = await findClip(root, 1, 5, 2);
    expect(found?.type).toBe("webm");
    expect(await fs.readFile(found!.path)).toEqual(WEBM);
  });

  it("re-upload with another format replaces the old file", async () => {
    await saveClip(root, 1, 5, 0, "audio/webm", WEBM);
    await saveClip(root, 1, 5, 0, "audio/mp4", MP4);
    expect(await fs.readdir(path.join(root, "1", "5"))).toEqual(["0.mp4"]);
  });

  it("rejects bad MIME (415), empty (400), too big (413) and mismatched magic (400)", async () => {
    expect(await saveClip(root, 1, 5, 0, "audio/wav", WEBM)).toMatchObject({ ok: false, status: 415 });
    expect(await saveClip(root, 1, 5, 0, "audio/webm", Buffer.alloc(0))).toMatchObject({ ok: false, status: 400 });
    const big = Buffer.concat([WEBM, Buffer.alloc(ANSWER_CLIP_MAX_BYTES)]);
    expect(await saveClip(root, 1, 5, 0, "audio/webm", big)).toMatchObject({ ok: false, status: 413 });
    expect(await saveClip(root, 1, 5, 0, "audio/webm", OGG)).toMatchObject({ ok: false, status: 400 });
    expect(await saveClip(root, 1, 5, 0, "audio/ogg", Buffer.from("not really audio at all"))).toMatchObject({ ok: false, status: 400 });
    expect(await listClips(root, 1, 5)).toEqual([]);
  });

  it("keeps users and sessions apart", async () => {
    await saveClip(root, 1, 5, 0, "audio/ogg", OGG);
    expect(await listClips(root, 2, 5)).toEqual([]);
    expect(await listClips(root, 1, 6)).toEqual([]);
    expect(await findClip(root, 2, 5, 0)).toBeNull();
  });

  it("ignores stray files when listing", async () => {
    await saveClip(root, 1, 5, 1, "audio/ogg", OGG);
    await fs.writeFile(path.join(root, "1", "5", "notes.txt"), "x");
    await fs.writeFile(path.join(root, "1", "5", "77.webm"), WEBM);
    expect(await listClips(root, 1, 5)).toEqual([1]);
  });

  it("deletes one clip, a session, and a user", async () => {
    await saveClip(root, 1, 5, 0, "audio/webm", WEBM);
    await saveClip(root, 1, 5, 1, "audio/webm", WEBM);
    await saveClip(root, 1, 6, 0, "audio/webm", WEBM);
    expect(await deleteClip(root, 1, 5, 0)).toBe(true);
    expect(await deleteClip(root, 1, 5, 0)).toBe(false);
    expect(await listClips(root, 1, 5)).toEqual([1]);
    expect(await deleteSessionClips(root, 1, 5)).toBe(1);
    expect(await listClips(root, 1, 5)).toEqual([]);
    expect(await listClips(root, 1, 6)).toEqual([0]);
    await deleteUserClips(root, 1);
    expect(await listClips(root, 1, 6)).toEqual([]);
  });
});

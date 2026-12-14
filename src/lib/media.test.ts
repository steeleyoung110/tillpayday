import { describe, expect, it } from "vitest";
import { chatFolder, checkFiles, describeAttachments, mediaPath, parseAttachments, readAttachments, ticketFolder } from "./media";

const U = "d84567f3-bb17-4c55-b1ff-8e4cfb4c13be";
const T = "0f7e3a10-1111-4222-8333-444455556666";

describe("media paths", () => {
  it("builds folders the storage rules understand", () => {
    expect(chatFolder({ kind: "org", org: "innovation-hub" }, U)).toBe(`c/org/innovation-hub/${U}/`);
    expect(chatFolder({ kind: "dm", member: U }, U)).toBe(`c/dm/${U}/${U}/`);
    expect(ticketFolder(T, U)).toBe(`t/${T}/${U}/`);
  });
  it("names files by random id and type, never by the user's filename", () => {
    expect(mediaPath(ticketFolder(T, U), "AB12-cd/../x", "image/jpeg")).toBe(`t/${T}/${U}/ab12-cdx.jpg`);
    expect(mediaPath("f/", "id", "video/quicktime")).toBe("f/id.mov");
    expect(() => mediaPath("f/", "id", "application/pdf")).toThrow();
  });
});

describe("checkFiles", () => {
  const f = (name: string, type: string, size = 1000) => ({ name, type, size });
  it("accepts photos and videos", () => {
    expect(checkFiles([f("a.jpg", "image/jpeg"), f("b.mov", "video/quicktime"), f("c.heic", "image/heic")])).toBeNull();
  });
  it("refuses other types, oversized, empty, and too many", () => {
    expect(checkFiles([f("doc.pdf", "application/pdf")])).toContain("isn't a photo or video");
    expect(checkFiles([f("big.mp4", "video/mp4", 60 * 1024 * 1024)])).toBe('"big.mp4" is 60 MB. The limit is 50 MB per file.');
    expect(checkFiles([f("e.jpg", "image/jpeg", 0)])).toContain("empty");
    expect(checkFiles([f("a.jpg", "image/jpeg")], 10)).toBe("Up to 10 photos or videos at a time.");
  });
});

describe("parseAttachments", () => {
  const folder = ticketFolder(T, U);
  const ok = { path: `${folder}x.jpg`, kind: "image", name: "leak.jpg", size: 1234, mime: "image/jpeg" };
  it("accepts files in the caller's own folder", () => {
    expect(parseAttachments([ok], folder)).toEqual({ ok: true, value: [ok] });
    expect(parseAttachments(undefined, folder)).toEqual({ ok: true, value: [] });
  });
  it("refuses other folders, traversal, odd kinds, and too many", () => {
    expect(parseAttachments([{ ...ok, path: `c/dm/${U}/${U}/x.jpg` }], folder).ok).toBe(false);
    expect(parseAttachments([{ ...ok, path: `${folder}../x.jpg` }], folder).ok).toBe(false);
    expect(parseAttachments([{ ...ok, path: `${folder}X Y.jpg` }], folder).ok).toBe(false);
    expect(parseAttachments([{ ...ok, kind: "pdf" }], folder).ok).toBe(false);
    expect(parseAttachments(Array(11).fill(ok), folder).ok).toBe(false);
    expect(parseAttachments("x", folder).ok).toBe(false);
  });
});

describe("readAttachments / describeAttachments", () => {
  it("reads stored lists tolerantly", () => {
    expect(readAttachments(null)).toEqual([]);
    expect(readAttachments([{ path: "a", kind: "image" }, { nope: 1 }, { path: "b", kind: "doc" }])).toEqual([{ path: "a", kind: "image" }]);
  });
  it("describes in plain words", () => {
    expect(describeAttachments([{ kind: "image" }])).toBe("a photo");
    expect(describeAttachments([{ kind: "image" }, { kind: "image" }, { kind: "video" }])).toBe("2 photos and a video");
    expect(describeAttachments([{ kind: "video" }, { kind: "video" }])).toBe("2 videos");
    expect(describeAttachments([])).toBe("");
  });
});

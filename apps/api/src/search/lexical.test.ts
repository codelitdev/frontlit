import { describe, expect, it } from "vitest";
import { buildLexicalIndex, editDistance, queryWords, searchLexical } from "./lexical";

const records = [
  {
    title: "Webhooks",
    heading: null,
    content: "Get notified when media changes.",
    position: 0,
  },
  {
    title: "Webhooks",
    heading: "Verify the signature",
    content: "Every webhook request is signed.",
    position: 1,
  },
  {
    title: "How it works",
    heading: "Changes feed",
    content: "To keep files in sync, poll the changes feed.",
    position: 0,
  },
  {
    title: "How it works",
    heading: "Image processing",
    content: "Thumbnails are made for images and videos.",
    position: 1,
  },
  {
    title: "React",
    heading: "useMediaLitUpload",
    content: "The upload hook without markup.",
    position: 0,
  },
  {
    title: "Next.js",
    heading: "Delete files",
    content: "await medialit.delete(mediaId);",
    position: 0,
  },
  {
    title: "Legal",
    heading: null,
    content: "Limitation of liability and data rates.",
    position: 0,
  },
  {
    title: "Self hosting",
    heading: "Storage",
    content: "Configure the bucket for your files.",
    context: "Docs › Self hosting\nRun it on your own server.",
    position: 0,
  },
];
const index = buildLexicalIndex(records);
const titles = (query: string) =>
  searchLexical(index, query, 5).map(
    (hit) => records[hit.index].heading ?? records[hit.index].title,
  );

describe("editDistance", () => {
  it("counts a swap of two letters as one typo", () => {
    expect(editDistance("thumbnial", "thumbnail", 2)).toBe(1);
    expect(editDistance("webhok", "webhook", 1)).toBe(1);
    expect(editDistance("abc", "xyz", 1)).toBe(2);
  });
});

describe("queryWords", () => {
  it("drops stop words unless nothing is left", () => {
    expect(queryWords("how do I delete a file").map((w) => w.word)).toEqual([
      "delete",
      "file",
    ]);
    expect(queryWords("how to").map((w) => w.word)).toEqual(["how", "to"]);
  });
});

describe("searchLexical", () => {
  it("tolerates typos", () => {
    const [hit] = searchLexical(index, "webhok", 1);
    expect(records[hit.index].title).toBe("Webhooks");
    expect(titles("thumbnial")).toEqual(["Image processing"]);
  });

  it("matches the last word as a prefix and camelCase parts", () => {
    expect(titles("thumbn")).toEqual(["Image processing"]);
    expect(titles("upload")[0]).toBe("useMediaLitUpload");
    expect(titles("useMediaLit")).toEqual(["useMediaLitUpload"]);
  });

  it("matches other forms of a word", () => {
    expect(titles("configuring")).toEqual(["Storage"]);
    expect(titles("configuration")).toEqual(["Storage"]);
  });

  it("matches the chunk's context", () => {
    expect(titles("own server")).toEqual(["Storage"]);
  });

  it("does not fuzz a word that matches as typed", () => {
    expect(titles("sync")).toEqual(["Changes feed"]);
  });

  it("ranks chunks matching more words, then title and heading matches, first", () => {
    expect(titles("how do I delete a file")[0]).toBe("Delete files");
    expect(titles("webhook signature")[0]).toBe("Verify the signature");
  });

  it("returns a snippet and the matched words", () => {
    const [hit] = searchLexical(index, "sync", 1);
    expect(hit.snippet).toContain("sync");
    expect(hit.matches).toEqual(["sync"]);
  });
});

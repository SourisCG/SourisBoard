import { describe, expect, it } from "vitest";
import { parseVideoEmbedUrl } from "@/features/notes/api/assets";

describe("parseVideoEmbedUrl", () => {
  it("parses YouTube watch, short, and youtu.be URLs into nocookie embeds", () => {
    expect(parseVideoEmbedUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toEqual({
      kind: "youtube",
      src: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
    });
    expect(parseVideoEmbedUrl("https://youtu.be/dQw4w9WgXcQ")).toEqual({
      kind: "youtube",
      src: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
    });
    expect(parseVideoEmbedUrl("https://youtube.com/shorts/abcDEF1234")).toEqual({
      kind: "youtube",
      src: "https://www.youtube-nocookie.com/embed/abcDEF1234",
    });
  });

  it("parses Vimeo URLs into player embeds", () => {
    expect(parseVideoEmbedUrl("https://vimeo.com/12345678")).toEqual({
      kind: "vimeo",
      src: "https://player.vimeo.com/video/12345678",
    });
  });

  it("supports vault-relative assets and direct https videos while rejecting unsafe schemes", () => {
    expect(parseVideoEmbedUrl("assets/demo.mp4")).toEqual({
      kind: "native",
      src: "assets/demo.mp4",
    });
    expect(parseVideoEmbedUrl("https://cdn.example.com/clip.webm")).toEqual({
      kind: "native",
      src: "https://cdn.example.com/clip.webm",
    });
    expect(parseVideoEmbedUrl("javascript:alert(1)")).toBeNull();
    expect(parseVideoEmbedUrl("http://cdn.example.com/clip.webm")).toBeNull();
    expect(parseVideoEmbedUrl("   ")).toBeNull();
  });
});

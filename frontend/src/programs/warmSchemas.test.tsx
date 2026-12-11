import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { exercise } from "../catalog/fixtures";
import type { SchemaMedia } from "../catalog/types";
import { schemaImageUrls, useWarmSchemas } from "./warmSchemas";

// Invented media rows on the allow-listed hosts.
const media = (kind: "image" | "video", url: string, thumb: string | null = null): SchemaMedia => ({
  kind,
  provider: "wger",
  url,
  thumb_url: thumb,
  licence: "CC-BY-SA-4.0",
  licence_url: "https://creativecommons.org/licenses/by-sa/4.0/",
  author: "Invented Author",
  source_url: "https://wger.de/en/exercise/1/view-base",
});
const ROW = exercise("row", "Row", { media: [media("image", "https://wger.de/media/row.png")] });
const PRESS = exercise("pr", "Press", {
  media: [media("video", "https://wger.de/media/press.mp4", "https://wger.de/media/press.jpg")],
});
const VARIATION = exercise("var", "Paused row", { parent_id: "row" });
const BAD = exercise("bad", "Bad", { media: [media("image", "http://evil.example.com/x.png")] });
const BY_ID = new Map([ROW, PRESS, VARIATION, BAD].map((e) => [e.id, e]));

describe("Schema warm-up", () => {
  afterEach(() => vi.restoreAllMocks());

  it("lists images and video thumbnails, inherited ones too, never a video or an off-list URL", () => {
    expect(schemaImageUrls(["row", "pr", "var", "bad", "missing"], BY_ID)).toEqual([
      "https://wger.de/media/row.png",
      "https://wger.de/media/press.jpg",
    ]);
  });

  function Warm({ ids, load }: { ids: string[]; load: (url: string) => void }) {
    useWarmSchemas(ids, BY_ID, load);
    return null;
  }

  it("requests each image while online, nothing offline", () => {
    const load = vi.fn();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { rerender } = render(<Warm ids={["row", "pr"]} load={load} />);
    expect(load).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    rerender(<Warm ids={["row", "pr"]} load={load} />);
    expect(load.mock.calls.map(([url]) => url)).toEqual(["https://wger.de/media/row.png", "https://wger.de/media/press.jpg"]);
  });

  it("loads through an image request by default", () => {
    const created: HTMLImageElement[] = [];
    const RealImage = window.Image;
    vi.stubGlobal(
      "Image",
      class extends RealImage {
        constructor() {
          super();
          created.push(this);
        }
      },
    );
    render(<Warm ids={["row"]} load={undefined as never} />);
    vi.unstubAllGlobals();
    expect(created.map((i) => i.src)).toEqual(["https://wger.de/media/row.png"]);
  });
});

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";
import { localDb } from "../db/local";
import { exercise } from "./fixtures";
import { SchemaThumb } from "./SchemaThumb";
import type { SchemaMedia } from "./types";

const IMAGE: SchemaMedia = {
  kind: "image",
  provider: "wger",
  url: "https://wger.de/media/exercise-images/475/a.jpg",
  thumb_url: "https://wger.de/media/exercise-images/475/a.jpg.400x400_q85.jpg",
  licence: "CC-BY-SA-4.0",
  licence_url: "https://creativecommons.org/licenses/by-sa/4.0/",
  author: "Imo Bard",
  source_url: "https://wger.de/en/exercise/475/view-base",
};
const VIDEO: SchemaMedia = { ...IMAGE, kind: "video", url: "https://wger.de/media/v.mp4", thumb_url: null };

function show(exerciseId: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/workout"]}>
        <Routes>
          <Route path="/workout" element={<SchemaThumb exerciseId={exerciseId} />} />
          <Route path="/exercises/:id" element={<p>sheet opened</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(async () => {
  await localDb.catalogExercises.bulkPut([
    exercise("wp", "Weighted pull-up", { media: [VIDEO, IMAGE] }),
    exercise("np", "Narrow pull-up", { parent_id: "wp" }),
    exercise("vo", "Video only", { media: [VIDEO] }),
    exercise("no", "Nothing"),
    exercise("ft", "Full only", { media: [{ ...IMAGE, thumb_url: null }] }),
  ]);
});

describe("SchemaThumb", () => {
  it("shows the first image's thumbnail with its credit and opens the Sheet", async () => {
    const user = userEvent.setup();
    show("wp");
    const link = await screen.findByRole("link", { name: /Weighted pull-up/ });
    expect(link).toHaveAttribute("href", "/exercises/wp");
    expect(link.querySelector("img")).toHaveAttribute("src", IMAGE.thumb_url);
    expect(link).toHaveTextContent("CC BY-SA 4.0");
    expect(link).toHaveTextContent("Imo Bard");
    await user.click(link);
    expect(await screen.findByText("sheet opened")).toBeInTheDocument();
  });

  it("uses the parent's Schema for a Variation", async () => {
    show("np");
    const link = await screen.findByRole("link", { name: /Narrow pull-up/ });
    expect(link).toHaveAttribute("href", "/exercises/np");
    expect(link.querySelector("img")).toHaveAttribute("src", IMAGE.thumb_url);
  });

  it("falls back to the full image without a thumbnail", async () => {
    show("ft");
    const link = await screen.findByRole("link", { name: /Full only/ });
    expect(link.querySelector("img")).toHaveAttribute("src", IMAGE.url);
  });

  it.each(["vo", "no", "unknown"])("renders nothing without an image (%s)", async (id) => {
    const { container } = show(id);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(container).toBeEmptyDOMElement();
  });
});

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Bars, LineChart, scale } from "./charts";

describe("scale", () => {
  it("maps a domain onto a range, and a flat domain onto its middle", () => {
    expect(scale(0, 10, 0, 100)(5)).toBe(50);
    expect(scale(10, 0, 0, 100)(10)).toBe(0);
    expect(scale(3, 3, 0, 100)(3)).toBe(50);
  });
});

describe("LineChart", () => {
  it("draws a line through the points, marks the flagged ones and labels the extremes", () => {
    const { container } = render(
      <LineChart
        label="e1RM"
        points={[
          { x: 0, y: 100, marked: true },
          { x: 7, y: 110, marked: false },
          { x: 14, y: 120, marked: true },
        ]}
        format={(n) => `${n} kg`}
      />,
    );
    const chart = screen.getByRole("img", { name: "e1RM" });
    expect(chart.querySelector("polyline")?.getAttribute("points")?.split(" ")).toHaveLength(3);
    expect(container.querySelectorAll("[data-mark]")).toHaveLength(2);
    expect(chart).toHaveTextContent("120 kg");
    expect(chart).toHaveTextContent("100 kg");
  });

  it("draws a lone point as a dot, and nothing at all without points", () => {
    const { container, rerender } = render(<LineChart label="x" points={[{ x: 0, y: 5, marked: false }]} />);
    expect(container.querySelectorAll("circle")).toHaveLength(1);
    expect(container.querySelector("polyline")).toBeNull();
    rerender(<LineChart label="x" points={[]} />);
    expect(container.querySelector("svg")).toBeNull();
  });

  it("can hide the axis labels for a sparkline", () => {
    render(<LineChart label="spark" compact points={[{ x: 0, y: 5, marked: false }, { x: 1, y: 6, marked: false }]} />);
    expect(screen.getByRole("img", { name: "spark" }).querySelectorAll("text")).toHaveLength(0);
  });
});

describe("Bars", () => {
  it("draws one bar per value, scaled to the largest, with the peak written", () => {
    const { container } = render(<Bars label="Lower" values={[0, 2, 4]} />);
    const bars = [...container.querySelectorAll("rect")].map((r) => Number(r.getAttribute("height")));
    expect(bars).toHaveLength(3);
    expect(bars[2]).toBeGreaterThan(bars[1]!);
    expect(bars[0]).toBe(0);
    expect(screen.getByRole("img", { name: "Lower" })).toHaveTextContent("4");
  });

  it("draws empty bars when every value is zero", () => {
    const { container } = render(<Bars label="Lower" values={[0, 0]} />);
    expect([...container.querySelectorAll("rect")].map((r) => r.getAttribute("height"))).toEqual(["0", "0"]);
  });
});

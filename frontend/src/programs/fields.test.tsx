import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TextField, parseBetween, parseWhole, rangeMax, rangeMin } from "./fields";

describe("field parsing", () => {
  it("reads whole numbers and decimals within bounds", () => {
    expect(parseWhole("", 1, 99)).toBeNull();
    expect(parseWhole("x", 1, 99)).toBeUndefined();
    expect(parseWhole("0", 1, 99)).toBeUndefined();
    expect(parseWhole("12", 1, 99)).toBe(12);
    expect(parseBetween("", 1, 150)).toBeNull();
    expect(parseBetween("0,5", 1, 150)).toBeUndefined();
    expect(parseBetween("72,5", 1, 150)).toBe(72.5);
    expect(parseBetween("151", 1, 150)).toBeUndefined();
  });

  it("keeps ranges ordered", () => {
    expect(rangeMin(undefined, null)).toBeUndefined();
    expect(rangeMin(null, null)).toBeNull();
    expect(rangeMin(null, 8)).toBeUndefined(); // the bottom cannot go while the top is set
    expect(rangeMin(9, 8)).toBeUndefined();
    expect(rangeMin(5, 8)).toBe(5);
    expect(rangeMax(null, 5)).toBeNull();
    expect(rangeMax(4, 5)).toBeUndefined();
    expect(rangeMax(6, 5)).toBe(6);
    expect(rangeMax(6, null)).toBe(6);
  });
});

describe("TextField", () => {
  it("saves each change, empty as null, and never a required field empty", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <>
        <TextField value="A" label="free" maxLength={5} onSave={onSave} />
        <TextField value="B" label="needed" maxLength={5} required onSave={onSave} multiline />
      </>,
    );
    await user.type(screen.getByLabelText("free"), "b");
    await user.clear(screen.getByLabelText("free"));
    expect(onSave.mock.calls).toEqual([["Ab"], [null]]);
    onSave.mockClear();
    await user.clear(screen.getByLabelText("needed"));
    expect(screen.getByLabelText("needed")).toHaveAttribute("aria-invalid", "true");
    expect(onSave).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("needed"), "  ");
    expect(onSave).not.toHaveBeenCalled();
  });
});

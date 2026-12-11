import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConfirmButton } from "./ConfirmButton";

describe("ConfirmButton", () => {
  it("needs a second tap, and forgets the first when focus leaves", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <>
        <ConfirmButton label="Delete" confirmLabel="Sure?" onConfirm={onConfirm} />
        <button type="button">Elsewhere</button>
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Sure?" }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});

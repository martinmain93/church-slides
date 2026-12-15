import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DeleteAllData } from "@/components/DeleteAllData";

describe("Delete all my data", () => {
  it("asks what to delete, then for the word typed, before doing anything", async () => {
    const onDelete = vi.fn(async () => undefined);
    render(<DeleteAllData device="computer" signedIn onDelete={onDelete} />);
    fireEvent.click(screen.getByTestId("delete-all-data"));
    fireEvent.click(screen.getByTestId("delete-all-account"));
    const confirm = screen.getByTestId("delete-all-confirm");
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByTestId("delete-all-word"), { target: { value: "delet" } });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByTestId("delete-all-word"), { target: { value: " Delete " } });
    fireEvent.click(confirm);
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith(true));
  });

  it("offers only this device when signed out", () => {
    render(<DeleteAllData device="browser" signedIn={false} onDelete={vi.fn()} />);
    fireEvent.click(screen.getByTestId("delete-all-data"));
    expect(screen.getByTestId("delete-all-device")).toHaveTextContent("Only what's in this browser");
    expect(screen.queryByTestId("delete-all-account")).toBeNull();
  });

  it("shows why the server refused, and stays open to try again", async () => {
    const onDelete = vi.fn().mockRejectedValueOnce(new Error("Before deleting your account, hand Bethlehem Chapel to another member."));
    render(<DeleteAllData device="computer" signedIn onDelete={onDelete} />);
    fireEvent.click(screen.getByTestId("delete-all-data"));
    fireEvent.click(screen.getByTestId("delete-all-account"));
    fireEvent.change(screen.getByTestId("delete-all-word"), { target: { value: "delete" } });
    fireEvent.click(screen.getByTestId("delete-all-confirm"));
    expect(await screen.findByTestId("delete-all-error")).toHaveTextContent("hand Bethlehem Chapel to another member");
    expect(screen.getByTestId("delete-all-confirm")).toBeEnabled();
  });
});

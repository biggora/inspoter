// @vitest-environment jsdom

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../test-utils";
import { BookmarkDialog } from "@/components/bookmarks/bookmark-dialog";
import { WORKSPACE_IMAGE_MAX_BYTES } from "@/lib/images/workspace-image";

const IMAGE_URL = "/api/images/cabcdefghijklmnopqrstuvwx";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  upload: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: mocks.toastError },
}));

vi.mock("@/components/bookmarks/api", () => {
  class ApiError extends Error {
    fieldErrors?: Record<string, string>;
    code?: string;

    constructor(
      message: string,
      fieldErrors?: Record<string, string>,
      code?: string,
    ) {
      super(message);
      this.fieldErrors = fieldErrors;
      this.code = code;
    }
  }

  return {
    ApiError,
    bookmarkFaviconApi: { suggest: vi.fn() },
    bookmarkIconApi: { upload: mocks.upload },
    bookmarksApi: { create: mocks.create, update: vi.fn() },
  };
});

function renderDialog() {
  return renderWithIntl(
    <BookmarkDialog
      state={{ mode: "create", categoryId: "category-a" }}
      categories={[{ id: "category-a", name: "Alpha" }]}
      onOpenChange={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
}

describe("BookmarkDialog icon upload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.create.mockResolvedValue({});
  });

  it("uploads a picked image, shows a preview and saves the returned url", async () => {
    const user = userEvent.setup();
    mocks.upload.mockResolvedValue({
      id: "cabcdefghijklmnopqrstuvwx",
      url: IMAGE_URL,
    });
    const { container } = renderDialog();

    const file = new File(["png"], "logo.png", { type: "image/png" });
    await user.upload(screen.getByLabelText("Upload an icon image"), file);

    await waitFor(() =>
      expect(screen.getByLabelText("Icon (optional)")).toHaveValue(IMAGE_URL),
    );
    expect(mocks.upload).toHaveBeenCalledWith(file);
    expect(
      container.ownerDocument.querySelector(`img[src="${IMAGE_URL}"]`),
    ).not.toBeNull();

    await user.type(screen.getByLabelText("Name"), "Docs");
    await user.type(screen.getByLabelText("URL"), "https://example.com");
    await user.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ icon: IMAGE_URL }),
    );

    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByLabelText("Icon (optional)")).toHaveValue("");
  });

  it("rejects an oversized file without calling the API", async () => {
    const user = userEvent.setup();
    renderDialog();

    const file = new File(
      [new Uint8Array(WORKSPACE_IMAGE_MAX_BYTES + 1)],
      "big.png",
      { type: "image/png" },
    );
    await user.upload(screen.getByLabelText("Upload an icon image"), file);

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "The image is too large. The limit is 512 KB.",
      ),
    );
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Icon (optional)")).toHaveValue("");
  });
});

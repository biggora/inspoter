import { expect, test } from "./fixtures/test";
import { login } from "./utils/auth";

// The permission picker of the token dialogs offers the token-only
// "Assistant configuration" group (agents:read). It is the one scope an in-app
// agent can never hold, so the only place to grant it is this dialog.
test("a token can be granted the Assistant configuration permission", async ({
  page,
}) => {
  const name = `E2E assistant config ${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;

  await login(page);
  await page.goto("/settings/webhooks");
  await page.getByRole("button", { name: "New token", exact: true }).click();

  const createDialog = page.getByRole("dialog");
  await createDialog.getByLabel("Name", { exact: true }).fill(name);

  const group = createDialog.getByRole("group", {
    name: "Assistant configuration",
  });
  await expect(group).toContainText("Never given to an in-app agent");
  const read = group.getByRole("checkbox", { name: "Search and read" });
  await expect(read).not.toBeChecked();
  await read.click();
  await expect(read).toBeChecked();

  await createDialog
    .getByRole("button", { name: "Create", exact: true })
    .click();
  await createDialog.getByRole("button", { name: "Done", exact: true }).click();

  // The saved scope shows in the table and is ticked again when the
  // permissions are reopened.
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row.getByText("agents:read", { exact: true })).toBeVisible();

  await row.getByRole("button", { name: "Permissions", exact: true }).click();
  const editDialog = page.getByRole("dialog");
  await expect(
    editDialog
      .getByRole("group", { name: "Assistant configuration" })
      .getByRole("checkbox", { name: "Search and read" }),
  ).toBeChecked();
  await editDialog.getByRole("button", { name: "Cancel", exact: true }).click();

  // Clean up so a rerun starts from the same table.
  await row.getByRole("button", { name: "Revoke", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Revoke", exact: true })
    .click();
  await row.getByRole("button", { name: "Delete", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(row).toHaveCount(0);
});

// Editing agents needs reading them, so the picker ties the two together:
// ticking write ticks read, and clearing read clears write (design §4.3).
test("agents:write ticks agents:read and clearing read clears write", async ({
  page,
}) => {
  await login(page);
  await page.goto("/settings/webhooks");
  await page.getByRole("button", { name: "New token", exact: true }).click();

  const group = page
    .getByRole("dialog")
    .getByRole("group", { name: "Assistant configuration" });
  const read = group.getByRole("checkbox", { name: "Search and read" });
  const write = group.getByRole("checkbox", {
    name: "Create and edit agents within this token's permissions",
  });
  await expect(group).toContainText("Editing requires read.");

  await write.click();
  await expect(write).toBeChecked();
  await expect(read).toBeChecked();

  await read.click();
  await expect(read).not.toBeChecked();
  await expect(write).not.toBeChecked();

  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
});

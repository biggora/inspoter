import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/test";
import { login } from "./utils/auth";

// FR-AGT-007, AC-AGT-019: an API token with agents:write edits an agent, the
// edit waits for review, and the dashboard says so: a banner on the agent card
// and in the chat, a confirmation before the agent is resumed, and "Mark
// reviewed". The token edits go through the public /api/v1 surface with a
// bearer token created here. Desktop only: the layout does not change between
// projects, and the flow is long.

async function api<T>(
  page: Page,
  workspace: string,
  url: string,
  init?: { method?: string; body?: unknown },
): Promise<T> {
  return page.evaluate(
    async ([requestUrl, workspaceId, method, body]) => {
      const response = await fetch(requestUrl, {
        method,
        headers: {
          "Content-Type": "application/json",
          "x-inspoter-workspace": workspaceId,
        },
        ...(body === null ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(
          `${method} ${requestUrl} failed: ${response.status} ${text}`,
        );
      }
      return (text ? JSON.parse(text) : null) as unknown;
    },
    [url, workspace, init?.method ?? "GET", init?.body ?? null] as const,
  ) as Promise<T>;
}

interface AgentState {
  isActive: boolean;
  tokenPromptEdit: { pending: boolean; at: string } | null;
}

test("a token edit waits for review: banner, confirmation before resuming, Mark reviewed", async ({
  page,
  request,
  testData,
}) => {
  test.setTimeout(120_000);

  await login(page);
  const workspace =
    (await page
      .locator("[data-workspace-id]")
      .first()
      .getAttribute("data-workspace-id")) ?? "";
  const agentName = testData.name("E2E token edit agent");
  const tokenName = testData.name("E2E token editor");
  const instructions = `Summarize the overnight logs ${testData.suffix}`;

  // Teardown runs in reverse registration order: revoke before delete.
  const token = await api<{ id: string; token: string }>(
    page,
    workspace,
    "/api/webhook-tokens",
    {
      method: "POST",
      body: { name: tokenName, scopes: ["agents:read", "agents:write"] },
    },
  );
  testData.registerTeardown({
    description: "token editor, delete",
    method: "DELETE",
    url: `/api/webhook-tokens/${token.id}?permanent=true`,
    workspaceId: workspace,
  });
  testData.registerTeardown({
    description: "token editor, revoke",
    method: "DELETE",
    url: `/api/webhook-tokens/${token.id}`,
    workspaceId: workspace,
  });
  const agent = await api<{ id: string }>(page, workspace, "/api/agents", {
    method: "POST",
    body: { name: agentName, instructions, scopes: [], isActive: true },
  });
  testData.registerTeardown({
    description: "agent edited by a token",
    method: "DELETE",
    url: `/api/agents/${agent.id}`,
    workspaceId: workspace,
  });

  const tokenPatch = async (data: Record<string, unknown>) => {
    const response = await request.patch(`/api/v1/agents/${agent.id}`, {
      headers: { Authorization: `Bearer ${token.token}` },
      data,
    });
    expect(response.status(), await response.text()).toBe(200);
  };
  const state = () =>
    api<AgentState>(page, workspace, `/api/agents/${agent.id}`);

  await test.step("the token rewrites the instructions", async () => {
    await tokenPatch({ instructions: `${instructions} and report failures` });
    expect((await state()).tokenPromptEdit?.pending).toBe(true);
  });

  await test.step("a new chat with this agent shows the notice and links to the card", async () => {
    await page.goto(`/agents?agentId=${agent.id}`);
    const notice = page.getByRole("status", {
      name: "Unreviewed API token edit",
    });
    await expect(notice).toContainText(
      "This agent runs instructions an API token changed on",
    );
    await expect(notice).toContainText("They have not been reviewed.");
    await notice.getByRole("link", { name: "Open agent" }).click();
    await expect(page).toHaveURL(new RegExp(`/agents/${agent.id}$`));
  });

  await test.step("the card names the token and keeps Mark reviewed at hand", async () => {
    const banner = page.getByRole("status", {
      name: "Unreviewed API token edit",
    });
    await expect(banner).toContainText(
      `Instructions changed by token ${tokenName} on`,
    );
    await expect(banner).toContainText("not reviewed");
    await expect(
      page.getByRole("button", { name: "Mark reviewed", exact: true }),
    ).toBeVisible();
  });

  await test.step("the token pauses the agent; resuming needs a confirmation", async () => {
    await tokenPatch({ isActive: false });
    expect((await state()).isActive).toBe(false);

    await page.reload();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Edit agent" });
    await dialog.getByRole("checkbox", { name: "Active", exact: true }).check();
    await dialog.getByRole("button", { name: "Save changes" }).click();

    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText(
      "This agent runs instructions an API token wrote.",
    );

    // Cancel: nothing was written, the agent is still paused.
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(confirm).toHaveCount(0);
    expect((await state()).isActive).toBe(false);

    // Confirm: the agent runs again, and the notice stays.
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Continue anyway" })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(async () => (await state()).isActive).toBe(true);
    expect((await state()).tokenPromptEdit?.pending).toBe(true);
    await expect(
      page.getByRole("status", { name: "Unreviewed API token edit" }),
    ).toBeVisible();
  });

  await test.step("the token's agents are listed in its permissions and revoke dialogs", async () => {
    await page.goto("/settings/webhooks");
    const row = page.getByRole("row").filter({ hasText: tokenName });
    await row.getByRole("button", { name: "Permissions", exact: true }).click();
    await expect(page.getByRole("dialog")).toContainText(
      `Agents this token has changed: ${agentName}.`,
    );
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Cancel", exact: true })
      .click();

    await row.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(page.getByRole("alertdialog")).toContainText(
      "Revoking the token does not undo those changes.",
    );
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
  });

  await test.step("a stale Mark reviewed reloads; the next one clears the notice", async () => {
    await page.goto(`/agents/${agent.id}`);
    const banner = page.getByRole("status", {
      name: "Unreviewed API token edit",
    });
    await expect(banner).toBeVisible();

    // The token writes again after the page loaded.
    await tokenPatch({ instructions: `${instructions} and page me` });
    await page
      .getByRole("button", { name: "Mark reviewed", exact: true })
      .click();
    await expect(
      page.getByText("The token changed this agent again."),
    ).toBeVisible();
    await expect(banner).toBeVisible();
    expect((await state()).tokenPromptEdit?.pending).toBe(true);

    await page
      .getByRole("button", { name: "Mark reviewed", exact: true })
      .click();
    await expect(banner).toHaveCount(0);
    expect((await state()).tokenPromptEdit?.pending).toBe(false);
  });

  await test.step("the chat shows no notice once reviewed", async () => {
    await page.goto(`/agents?agentId=${agent.id}`);
    await expect(
      page.getByRole("textbox", { name: "Message the agent" }),
    ).toBeVisible();
    await expect(
      page.getByRole("status", { name: "Unreviewed API token edit" }),
    ).toHaveCount(0);
  });
});

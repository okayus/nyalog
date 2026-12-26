import { test, expect, type Page } from "@playwright/test";

// 画面は端末のローカル日付で「今日」までを出すので、同じ数え方で作る。
function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function openHistory(page: Page, title: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "タスク管理" }).click();
  await page.getByRole("button", { name: `${title} の履歴` }).click();
  await expect(page.getByRole("heading", { level: 2, name: `${title} の履歴` })).toBeVisible();
}

test("a missed due date can be checked and unchecked from the history", async ({ page }) => {
  const name = `e2e-history-${Date.now()}`;
  const cat = await page.request.post("/api/cats", { data: { name } });
  const catId = (await cat.json()).id as string;
  // 予定日は 3 日前と昨日の 2 回
  const task = await page.request.post("/api/tasks", {
    data: {
      title: name,
      recurrence: { type: "interval_days", days: 2 },
      startDate: daysAgo(3),
      catIds: [catId],
    },
  });
  const taskId = (await task.json()).id as string;

  await openHistory(page, name);
  const checks = page.getByRole("checkbox", { name });
  await expect(checks).toHaveCount(2);
  await expect(checks.nth(0)).not.toBeChecked();
  await checks.nth(0).click();
  await expect(checks.nth(0)).toBeChecked();

  // 開き直しても残っていて、もう一方の予定日には付いていない
  await openHistory(page, name);
  await expect(checks).toHaveCount(2);
  await expect(checks.nth(0)).toBeChecked();
  await expect(checks.nth(1)).not.toBeChecked();

  // 付けるときと違い、外すのは確認してから
  await checks.nth(0).click();
  await page.getByRole("dialog").getByRole("button", { name: "外す" }).click();
  await expect(checks.nth(0)).not.toBeChecked();

  await page.request.delete(`/api/tasks/${taskId}`);
  await page.request.delete(`/api/cats/${catId}`);
});

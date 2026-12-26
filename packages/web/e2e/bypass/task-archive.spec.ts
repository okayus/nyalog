import { test, expect } from "@playwright/test";

test("archiving hides a task but keeps its history, and can be undone", async ({ page }) => {
  const now = new Date();
  const today = now.toLocaleDateString("sv-SE"); // YYYY-MM-DD
  const title = `e2e-archive-${Date.now()}`;
  const cat = await page.request.post("/api/cats", { data: { name: `cat-of-${title}` } });
  const catId = (await cat.json()).id as string;
  const task = await page.request.post("/api/tasks", {
    data: { title, recurrence: { type: "daily" }, startDate: today, catIds: [catId] },
  });
  const taskId = (await task.json()).id as string;
  await page.request.post(`/api/tasks/${taskId}/completions`, {
    data: { catId, dueDate: today, completedAt: now.toISOString() },
  });

  // 今日のタスク (画面) と due 一覧 (PAT の呼び出し側) の両方に出るか
  const scheduled = async () => {
    const list = await (await page.request.get(`/api/tasks/today?date=${today}`)).text();
    const due = await (await page.request.get(`/api/tasks/due?from=${today}&to=${today}`)).text();
    return [list.includes(taskId), due.includes(taskId)];
  };
  expect(await scheduled()).toEqual([true, true]);

  await page.goto("/");
  await page.getByRole("button", { name: "タスク管理" }).click();
  await page.getByRole("button", { name: `${title} をアーカイブ` }).click();
  await expect(page.getByRole("button", { name: `${title} をアーカイブ` })).toHaveCount(0);
  expect(await scheduled()).toEqual([false, false]);

  // リロード後もアーカイブ済みの側にあり、完了の履歴が残っている
  await page.goto("/");
  await page.getByRole("button", { name: "タスク管理" }).click();
  await page.getByText("アーカイブ済み").click();
  await page.getByRole("button", { name: `${title} の履歴` }).click();
  await expect(page.getByRole("checkbox", { name: title })).toBeChecked();

  await page.getByRole("button", { name: "戻る" }).click();
  await page.getByText("アーカイブ済み").click();
  await page.getByRole("button", { name: `${title} を元に戻す` }).click();
  await expect(page.getByRole("button", { name: `${title} をアーカイブ` })).toBeVisible();
  expect(await scheduled()).toEqual([true, true]);

  await page.request.delete(`/api/tasks/${taskId}`);
  await page.request.delete(`/api/cats/${catId}`);
});

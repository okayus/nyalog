import type { TaskHistoryEntry } from "../api";
import { toDateOnly, toHHMM } from "../local-date";

// タスク履歴の表示用ロジック。すべて純粋関数。

export type HistoryDay = { dueDate: string; entries: TaskHistoryEntry[] };
export type HistoryMonth = { month: string; days: HistoryDay[] };

// entries は予定日の新しい順 (API の並び) なので、直前の月・日と比べるだけで束ねられる。
export function groupByMonth(entries: readonly TaskHistoryEntry[]): HistoryMonth[] {
  const months: HistoryMonth[] = [];
  for (const entry of entries) {
    const month = entry.dueDate.slice(0, 7);
    if (months.at(-1)?.month !== month) months.push({ month, days: [] });
    const days = months[months.length - 1].days;
    if (days.at(-1)?.dueDate !== entry.dueDate) days.push({ dueDate: entry.dueDate, entries: [] });
    days[days.length - 1].entries.push(entry);
  }
  return months;
}

// カレンダー日付は UTC 0:00 として扱う (worker/domain/cat-task.ts の DateOnly と同じ)。
const monthFormat = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric",
  month: "long",
  timeZone: "UTC",
});
const dayFormat = new Intl.DateTimeFormat("ja-JP", {
  month: "numeric",
  day: "numeric",
  weekday: "short",
  timeZone: "UTC",
});

export function monthLabel(month: string): string {
  return monthFormat.format(new Date(`${month}-01T00:00:00Z`));
}

export function dayLabel(dueDate: string): string {
  return dayFormat.format(new Date(`${dueDate}T00:00:00Z`));
}

// 予定日と違う日に付けたチェックは、時刻だけだと当日の完了に見えるので日付も出す。
export function completionLabel(dueDate: string, completedAt: string): string {
  const d = new Date(completedAt);
  const time = toHHMM(completedAt);
  return toDateOnly(d) === dueDate ? time : `${d.getMonth() + 1}/${d.getDate()} ${time}`;
}

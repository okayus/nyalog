import { describe, expect, it } from "vitest";
import { DEFAULT_THEME_COLOR } from "../../../worker/domain/cat";
import type { TaskHistoryEntry } from "../../api";
import { completionLabel, dayLabel, groupByMonth, monthLabel } from "../task-history-display";

function mkEntry(dueDate: string, catId: string): TaskHistoryEntry {
  const cat = { id: catId, name: catId, themeColor: DEFAULT_THEME_COLOR };
  return { dueDate, cat, completion: null };
}

describe("groupByMonth", () => {
  it("bundles consecutive entries by month, then by due date, keeping the order", () => {
    const entries = [
      mkEntry("2027-01-02", "a"),
      mkEntry("2027-01-02", "b"),
      mkEntry("2026-12-30", "a"),
      mkEntry("2026-12-27", "a"),
    ];
    const shape = groupByMonth(entries).map(({ month, days }) => [
      month,
      days.map((day) => [day.dueDate, day.entries.map((e) => e.cat.id)]),
    ]);
    expect(shape).toEqual([
      ["2027-01", [["2027-01-02", ["a", "b"]]]],
      [
        "2026-12",
        [
          ["2026-12-30", ["a"]],
          ["2026-12-27", ["a"]],
        ],
      ],
    ]);
  });
});

describe("labels", () => {
  it("formats calendar dates without shifting them by the local timezone", () => {
    expect(monthLabel("2026-12")).toBe("2026年12月");
    expect(dayLabel("2026-12-24")).toBe("12/24(木)");
  });

  it("shows only the time when completed on the due date, and the date too otherwise", () => {
    const at = new Date(2026, 11, 26, 9, 5).toISOString();
    expect(completionLabel("2026-12-26", at)).toBe("09:05");
    expect(completionLabel("2026-12-24", at)).toBe("12/26 09:05");
  });
});

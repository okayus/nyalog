import { z } from "zod";
import { ok, err, type Result } from "neverthrow";
import { CatId } from "./cat";
import { SpaceId } from "./space";

// --- Branded Types ---

export type CatTaskId = string & { readonly __brand: unique symbol };
export const CatTaskId = z
  .string()
  .uuid()
  .transform((v) => v as CatTaskId);

export type TaskCompletionId = string & { readonly __brand: unique symbol };
export const TaskCompletionId = z
  .string()
  .uuid()
  .transform((v) => v as TaskCompletionId);

// カレンダー日付 (YYYY-MM-DD)。タイムゾーン非依存に扱う前提で、UTC 0:00 として
// Date 化したものを差分計算に使う (ローカルタイムを跨いだ day shift を避ける)。
export type DateOnly = string & { readonly __brand: unique symbol };
export const DateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "DateOnly must be YYYY-MM-DD")
  // 入力文字列を Date 経由で round-trip させて実在性を検証する。
  // 単に Date.parse 成功で済ますと 2026-02-30 が 2026-03-02 に rollover してすり抜けるため。
  .refine(
    (d) => {
      const dt = new Date(`${d}T00:00:00Z`);
      return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === d;
    },
    { message: "Invalid date" },
  )
  .transform((v) => v as DateOnly);

export type TaskTitle = string & { readonly __brand: unique symbol };
export const TaskTitle = z
  .string()
  .min(1)
  .max(100)
  .transform((v) => v as TaskTitle);

export type TaskNotes = string & { readonly __brand: unique symbol };
export const TaskNotes = z
  .string()
  .max(2000)
  .transform((v) => v as TaskNotes);

// 完了時刻 (ISO datetime)。toilet-record の Timestamp と同じく未来 60s まで許容し、
// 受信時に UTC の Z 表記へ正規化する (ADR-009 §4。オフセット付きで送る機械呼び出しが混ざる)。
export type CompletedAt = string & { readonly __brand: unique symbol };
export const CompletedAt = z
  .string()
  .datetime({ offset: true })
  .refine((v) => Date.parse(v) <= Date.now() + 60_000, {
    message: "completedAt must not be in the future",
  })
  .transform((v) => new Date(v).toISOString() as CompletedAt);

// --- Recurrence (Discriminated Union) ---
//
// daily         — 毎日
// interval_days — N 日ごと (startDate 起点で diff % N == 0 の日にだけ発火)
// interval_months — M 月ごと (startDate の day-of-month と一致しつつ月差 % M == 0)
//                   末日問題は許容: 1/31 の月次タスクは 31 日のない月では発火しない。
//                   "毎月末日" UX が必要になったら recurrence の variant を増やす
// once          — startDate 当日のみ

export const Recurrence = z.discriminatedUnion("type", [
  z.object({ type: z.literal("daily") }),
  z.object({
    type: z.literal("interval_days"),
    days: z.number().int().min(1).max(365),
  }),
  z.object({
    type: z.literal("interval_months"),
    months: z.number().int().min(1).max(60),
  }),
  z.object({ type: z.literal("once") }),
]);
export type Recurrence = z.infer<typeof Recurrence>;

const RecurrenceTypeEnum = z.enum(["daily", "interval_days", "interval_months", "once"]);
export type RecurrenceType = z.infer<typeof RecurrenceTypeEnum>;

// --- Domain Type ---

export type CatTask = {
  id: CatTaskId;
  spaceId: SpaceId;
  title: TaskTitle;
  recurrence: Recurrence;
  startDate: DateOnly;
  endDate: DateOnly | null;
  notes: TaskNotes | null;
  archivedAt: string | null;
  catIds: CatId[];
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TaskCompletion = {
  id: TaskCompletionId;
  taskId: CatTaskId;
  catId: CatId;
  dueDate: DateOnly;
  completedAt: CompletedAt;
  completedBy: string | null;
  createdAt: string;
};

// --- Error ---

export type CatTaskError =
  | { type: "validation_error"; message: string; issues: z.ZodIssue[] }
  | { type: "not_found"; id: string }
  | { type: "cat_not_found"; catId: string }
  | { type: "completion_not_found"; id: string };

// --- API Input Schemas ---

export const CreateCatTaskSchema = z
  .object({
    title: TaskTitle,
    recurrence: Recurrence,
    startDate: DateOnly,
    endDate: DateOnly.nullable().optional().default(null),
    notes: TaskNotes.nullable().optional().default(null),
    catIds: z.array(CatId).min(1, "At least one cat is required").max(50),
  })
  .refine((v) => v.endDate === null || v.endDate >= v.startDate, {
    message: "endDate must be on or after startDate",
    path: ["endDate"],
  });
export type CreateCatTaskInput = z.infer<typeof CreateCatTaskSchema>;

// 更新は recurrence / startDate を変えない (履歴と due-date の整合を壊さないため)。
// 変更したい場合は新規タスクを作成し直す前提。
export const UpdateCatTaskSchema = z.object({
  title: TaskTitle.optional(),
  endDate: DateOnly.nullable().optional(),
  notes: TaskNotes.nullable().optional(),
  archived: z.boolean().optional(),
  catIds: z.array(CatId).min(1).max(50).optional(),
});
export type UpdateCatTaskInput = z.infer<typeof UpdateCatTaskSchema>;

// GET /api/tasks/due の期間 (ADR-009 §3)。両端含めて 62 日 (暦の 2 か月) まで。
export const MAX_DUE_RANGE_DAYS = 62;

export const DueRangeSchema = z
  .object({ from: DateOnly, to: DateOnly })
  .refine((r) => r.from <= r.to, { message: "from must be on or before to", path: ["to"] })
  .refine((r) => dayDiff(r.to, r.from) + 1 <= MAX_DUE_RANGE_DAYS, {
    message: `Range must span at most ${MAX_DUE_RANGE_DAYS} days`,
    path: ["to"],
  });
export type DueRange = z.infer<typeof DueRangeSchema>;

// GET /api/tasks/due の 1 要素。(task × cat × dueDate) ごとに 1 件。
// 応答もこのスキーマで parse してから返す (senders の schema をここから生成するため)。
export const DueItemSchema = z.object({
  taskId: CatTaskId,
  title: TaskTitle,
  catId: CatId,
  catName: z.string().min(1),
  dueDate: DateOnly,
  completed: z.boolean(),
});
export type DueItem = z.infer<typeof DueItemSchema>;

// GET /api/tasks/:id/history の窓。to 以前の予定日を新しい順に limit 日ぶん返す。
export const MAX_HISTORY_LIMIT = 100;

export const TaskHistoryQuerySchema = z.object({
  to: DateOnly,
  limit: z.coerce.number().int().min(1).max(MAX_HISTORY_LIMIT),
});
export type TaskHistoryQuery = z.infer<typeof TaskHistoryQuerySchema>;

export const CreateCompletionSchema = z.object({
  catId: CatId,
  dueDate: DateOnly,
  // completedAt は通常 now、ただし「過去の済を後付け」もあり得るのでクライアントが送る
  completedAt: CompletedAt,
});
export type CreateCompletionInput = z.infer<typeof CreateCompletionSchema>;

// --- DB Row Schema (境界での再パース用) ---

export const CatTaskRowSchema = z
  .object({
    id: CatTaskId,
    spaceId: SpaceId,
    title: TaskTitle,
    recurrenceType: RecurrenceTypeEnum,
    recurrenceValue: z.number().int().nullable(),
    startDate: DateOnly,
    endDate: DateOnly.nullable(),
    notes: TaskNotes.nullable(),
    archivedAt: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .refine(
    (row) => {
      if (row.recurrenceType === "interval_days" || row.recurrenceType === "interval_months") {
        return row.recurrenceValue !== null && row.recurrenceValue >= 1;
      }
      return true;
    },
    { message: "recurrence_value must be >=1 for interval_* recurrence" },
  );
export type CatTaskRow = z.infer<typeof CatTaskRowSchema>;

export const TaskCompletionRowSchema = z.object({
  id: TaskCompletionId,
  taskId: CatTaskId,
  catId: CatId,
  dueDate: DateOnly,
  completedAt: CompletedAt,
  completedBy: z.string().nullable(),
  createdAt: z.string(),
});

// --- Row <-> Domain conversion ---

export function rowToRecurrence(
  recurrenceType: RecurrenceType,
  recurrenceValue: number | null,
): Recurrence {
  switch (recurrenceType) {
    case "daily":
      return { type: "daily" };
    case "once":
      return { type: "once" };
    case "interval_days":
      // CatTaskRowSchema の refine で保証済み
      return { type: "interval_days", days: recurrenceValue as number };
    case "interval_months":
      return { type: "interval_months", months: recurrenceValue as number };
  }
}

export function recurrenceToColumns(recurrence: Recurrence): {
  recurrenceType: RecurrenceType;
  recurrenceValue: number | null;
} {
  switch (recurrence.type) {
    case "daily":
      return { recurrenceType: "daily", recurrenceValue: null };
    case "once":
      return { recurrenceType: "once", recurrenceValue: null };
    case "interval_days":
      return { recurrenceType: "interval_days", recurrenceValue: recurrence.days };
    case "interval_months":
      return { recurrenceType: "interval_months", recurrenceValue: recurrence.months };
  }
}

// --- Pure Validation Functions ---

export function parseCatTaskId(input: string): Result<CatTaskId, CatTaskError> {
  const r = CatTaskId.safeParse(input);
  if (!r.success) {
    return err({ type: "validation_error", message: "Invalid task ID", issues: r.error.issues });
  }
  return ok(r.data);
}

export function parseTaskCompletionId(input: string): Result<TaskCompletionId, CatTaskError> {
  const r = TaskCompletionId.safeParse(input);
  if (!r.success) {
    return err({
      type: "validation_error",
      message: "Invalid completion ID",
      issues: r.error.issues,
    });
  }
  return ok(r.data);
}

export function parseDateOnly(input: string): Result<DateOnly, CatTaskError> {
  const r = DateOnly.safeParse(input);
  if (!r.success) {
    return err({ type: "validation_error", message: "Invalid date", issues: r.error.issues });
  }
  return ok(r.data);
}

export function parseCreateCatTask(input: unknown): Result<CreateCatTaskInput, CatTaskError> {
  const r = CreateCatTaskSchema.safeParse(input);
  if (!r.success) {
    return err({ type: "validation_error", message: "Invalid task data", issues: r.error.issues });
  }
  return ok(r.data);
}

export function parseUpdateCatTask(input: unknown): Result<UpdateCatTaskInput, CatTaskError> {
  const r = UpdateCatTaskSchema.safeParse(input);
  if (!r.success) {
    return err({ type: "validation_error", message: "Invalid task data", issues: r.error.issues });
  }
  return ok(r.data);
}

export function parseDueRange(input: {
  from: string | undefined;
  to: string | undefined;
}): Result<DueRange, CatTaskError> {
  const r = DueRangeSchema.safeParse(input);
  if (!r.success) {
    return err({ type: "validation_error", message: "Invalid due range", issues: r.error.issues });
  }
  return ok(r.data);
}

export function parseTaskHistoryQuery(input: {
  to: string | undefined;
  limit: string | undefined;
}): Result<TaskHistoryQuery, CatTaskError> {
  const r = TaskHistoryQuerySchema.safeParse(input);
  if (!r.success) {
    return err({
      type: "validation_error",
      message: "Invalid history query",
      issues: r.error.issues,
    });
  }
  return ok(r.data);
}

export function parseCreateCompletion(input: unknown): Result<CreateCompletionInput, CatTaskError> {
  const r = CreateCompletionSchema.safeParse(input);
  if (!r.success) {
    return err({
      type: "validation_error",
      message: "Invalid completion data",
      issues: r.error.issues,
    });
  }
  return ok(r.data);
}

// --- Pure Scheduling Logic ---

function dateOnlyToUtcEpoch(d: DateOnly): number {
  return Date.parse(`${d}T00:00:00Z`);
}

function utcEpochToDateOnly(ms: number): DateOnly {
  return new Date(ms).toISOString().slice(0, 10) as DateOnly;
}

function dayDiff(a: DateOnly, b: DateOnly): number {
  const ms = dateOnlyToUtcEpoch(a) - dateOnlyToUtcEpoch(b);
  return Math.round(ms / 86_400_000);
}

function inRange(date: DateOnly, start: DateOnly, end: DateOnly | null): boolean {
  if (date < start) return false;
  if (end !== null && date > end) return false;
  return true;
}

export type TaskSchedule = {
  recurrence: Recurrence;
  startDate: DateOnly;
  endDate: DateOnly | null;
};

export function isDueOn(task: TaskSchedule, date: DateOnly): boolean {
  if (!inRange(date, task.startDate, task.endDate)) return false;
  switch (task.recurrence.type) {
    case "daily":
      return true;
    case "once":
      return date === task.startDate;
    case "interval_days": {
      const diff = dayDiff(date, task.startDate);
      return diff >= 0 && diff % task.recurrence.days === 0;
    }
    case "interval_months": {
      // 同 day-of-month + 月差 % M == 0。
      // 1/31 のタスクは 31 日のない月では発火しない (許容仕様)。
      const [sy, sm, sd] = task.startDate.split("-").map(Number);
      const [dy, dm, dd] = date.split("-").map(Number);
      if (sd !== dd) return false;
      const monthDiff = (dy - sy) * 12 + (dm - sm);
      return monthDiff >= 0 && monthDiff % task.recurrence.months === 0;
    }
  }
}

// from..to の閉区間 (両端含む) を 1 日ずつ走査して due-date を抽出。
// 月カレンダー 1 画面で高々 ~31 日なのでループのコストは無視できる。
export function enumerateDueDates(
  task: TaskSchedule,
  range: { from: DateOnly; to: DateOnly },
): DateOnly[] {
  const fromMs = dateOnlyToUtcEpoch(range.from);
  const toMs = dateOnlyToUtcEpoch(range.to);
  if (fromMs > toMs) return [];
  const result: DateOnly[] = [];
  for (let t = fromMs; t <= toMs; t += 86_400_000) {
    const d = utcEpochToDateOnly(t);
    if (isDueOn(task, d)) result.push(d);
  }
  return result;
}

// --- Archive ---

// 履歴はアーカイブした日で止まる。もう一度アーカイブしたときに時刻が進むと、
// 使っていない期間の予定日が未チェックとして並ぶので、最初の時刻を保つ。
export function nextArchivedAt(
  current: string | null,
  archived: boolean,
  now: string,
): string | null {
  return archived ? (current ?? now) : null;
}

// --- History ---

export type HistoryWindow = {
  dueDates: DateOnly[];
  // 次のページの to。null なら開始日まで読んだ。
  nextTo: DateOnly | null;
};

// to 以前の予定日を新しい順に limit 件。
// 開始日はどの recurrence でも予定日なので、最も古い予定日が開始日より後なら続きがある。
export function historyWindow(task: TaskSchedule, to: DateOnly, limit: number): HistoryWindow {
  const startMs = dateOnlyToUtcEpoch(task.startDate);
  const dueDates: DateOnly[] = [];
  for (let t = dateOnlyToUtcEpoch(to); t >= startMs && dueDates.length < limit; t -= 86_400_000) {
    const d = utcEpochToDateOnly(t);
    if (isDueOn(task, d)) dueDates.push(d);
  }
  const oldest = dueDates.at(-1);
  const nextTo =
    oldest !== undefined && oldest > task.startDate
      ? utcEpochToDateOnly(dateOnlyToUtcEpoch(oldest) - 86_400_000)
      : null;
  return { dueDates, nextTo };
}

export type TaskHistoryEntry = {
  dueDate: DateOnly;
  catId: CatId;
  completion: TaskCompletion | null;
};

// (予定日 × 対象の猫) に完了を重ね、予定日の新しい順に並べる。
// 対象から外した猫の完了は cat_task_cats に無くても残るので、予定に無い完了も落とさない。
export function buildTaskHistory(
  dueDates: readonly DateOnly[],
  catIds: readonly CatId[],
  completions: readonly TaskCompletion[],
): TaskHistoryEntry[] {
  const key = (dueDate: DateOnly, catId: CatId) => `${dueDate}|${catId}`;
  const rest = new Map(completions.map((c) => [key(c.dueDate, c.catId), c]));
  const scheduled = dueDates.flatMap((dueDate) =>
    catIds.map((catId) => {
      const k = key(dueDate, catId);
      const completion = rest.get(k) ?? null;
      rest.delete(k);
      return { dueDate, catId, completion };
    }),
  );
  const unscheduled = [...rest.values()].map((completion) => ({
    dueDate: completion.dueDate,
    catId: completion.catId,
    completion,
  }));
  return [...scheduled, ...unscheduled].sort((a, b) => b.dueDate.localeCompare(a.dueDate));
}

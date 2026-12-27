import { sql } from "drizzle-orm";
import {
  check,
  sqliteTable,
  text,
  index,
  integer,
  primaryKey,
  real,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  displayName: text("display_name").notNull(),
  createdAt: text("created_at").notNull(),
});

export const credentials = sqliteTable(
  "credentials",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    publicKey: text("public_key").notNull(),
    counter: integer("counter").notNull(),
    transports: text("transports"),
    deviceName: text("device_name"),
    backedUp: integer("backed_up", { mode: "boolean" }).notNull(),
    createdAt: text("created_at").notNull(),
    lastUsedAt: text("last_used_at"),
  },
  (t) => ({
    userIdIdx: index("credentials_user_id_idx").on(t.userId),
  }),
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => ({
    userIdIdx: index("sessions_user_id_idx").on(t.userId),
  }),
);

export const spaces = sqliteTable("spaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: text("created_at").notNull(),
});

export const spaceMembers = sqliteTable(
  "space_members",
  {
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "member"] }).notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.spaceId, t.userId] }),
    userIdIdx: index("space_members_user_id_idx").on(t.userId),
  }),
);

// スペースへの招待。平文トークンは発行レスポンスと招待リンクにしか存在せず、
// DB には sha256 hex だけを置く (漏洩しても DB からは復元できない)。
// role は 'member' 固定 — 招待から owner は生えない (昇格が要るなら ops の SQL でやる)。
export const invites = sqliteTable(
  "invites",
  {
    id: text("id").primaryKey(),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    role: text("role", { enum: ["member"] }).notNull(),
    expiresAt: text("expires_at").notNull(),
    consumedAt: text("consumed_at"),
    // 使った人が消えても「使われた」事実は監査として残す
    consumedByUserId: text("consumed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("invites_token_hash_uniq").on(t.tokenHash),
    index("invites_space_id_idx").on(t.spaceId),
    // text(..., { enum }) は型だけの制約で SQL には出ない。DB 側でも縛る。
    check("invites_role_check", sql`${t.role} = 'member'`),
  ],
);

// 機械呼び出し用の personal access token (ADR-009)。平文は発行レスポンスにしか存在せず、
// DB には sha256(token + PAT_PEPPER) だけ置く。失効は行を残して revoked_at を立てる
// (いつ死んだかを一覧で見せる)。scopes は JSON 配列の TEXT (domain/pat.ts の parseScopes で読む)。
export const personalAccessTokens = sqliteTable(
  "personal_access_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    scopes: text("scopes").notNull(),
    createdAt: text("created_at").notNull(),
    lastUsedAt: text("last_used_at"),
    expiresAt: text("expires_at"),
    revokedAt: text("revoked_at"),
  },
  (t) => [
    uniqueIndex("personal_access_tokens_token_hash_uniq").on(t.tokenHash),
    index("personal_access_tokens_user_id_revoked_at_idx").on(t.userId, t.revokedAt),
  ],
);

// toilet-records POST の Idempotency-Key (ADR-009 §2)。同じ利用者が同じ key で再送したら、
// 保存した応答をそのまま返す。記録の INSERT と同じ batch で入れるので、同時到着は PK 衝突で
// 片方だけが記録を作る。30 日より古い行は次の書き込みのついでに消す。
export const idempotencyKeys = sqliteTable(
  "idempotency_keys",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    requestHash: text("request_hash").notNull(),
    responseStatus: integer("response_status").notNull(),
    responseBody: text("response_body").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.key] }),
    index("idempotency_keys_user_id_created_at_idx").on(t.userId, t.createdAt),
  ],
);

export const cats = sqliteTable(
  "cats",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    birthday: text("birthday"),
    themeColor: text("theme_color").notNull().default("gray"),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    createdBy: text("created_by").references(() => users.id),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => ({
    spaceIdIdx: index("cats_space_id_idx").on(t.spaceId),
  }),
);

export const toiletRecords = sqliteTable(
  "toilet_records",
  {
    id: text("id").primaryKey(),
    catId: text("cat_id")
      .notNull()
      .references(() => cats.id, { onDelete: "cascade" }),
    type: text("type", { enum: ["urination", "defecation"] }).notNull(),
    timestamp: text("timestamp").notNull(),
    condition: text("condition", {
      enum: ["normal", "soft", "diarrhea", "hard", "bloody"],
    }),
    createdBy: text("created_by").references(() => users.id),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => ({
    catIdTimestampIdx: index("toilet_records_cat_id_timestamp_idx").on(t.catId, t.timestamp),
  }),
);

export const weightRecords = sqliteTable(
  "weight_records",
  {
    id: text("id").primaryKey(),
    catId: text("cat_id")
      .notNull()
      .references(() => cats.id, { onDelete: "cascade" }),
    weightGrams: integer("weight_grams").notNull(),
    measuredAt: text("measured_at").notNull(),
    createdBy: text("created_by").references(() => users.id),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => ({
    catIdMeasuredAtIdx: index("weight_records_cat_id_measured_at_idx").on(t.catId, t.measuredAt),
  }),
);

export const medicalRecords = sqliteTable(
  "medical_records",
  {
    id: text("id").primaryKey(),
    catId: text("cat_id")
      .notNull()
      .references(() => cats.id, { onDelete: "cascade" }),
    type: text("type", { enum: ["blood_test", "other"] }).notNull(),
    recordedAt: text("recorded_at").notNull(),
    title: text("title"),
    notes: text("notes"),
    createdBy: text("created_by").references(() => users.id),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => ({
    catIdRecordedAtIdx: index("medical_records_cat_id_recorded_at_idx").on(t.catId, t.recordedAt),
  }),
);

export const medicalRecordAttachments = sqliteTable(
  "medical_record_attachments",
  {
    id: text("id").primaryKey(),
    medicalRecordId: text("medical_record_id")
      .notNull()
      .references(() => medicalRecords.id, { onDelete: "cascade" }),
    r2Key: text("r2_key").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    originalFilename: text("original_filename"),
    createdAt: text("created_at").notNull(),
  },
  (t) => ({
    medicalRecordIdIdx: index("medical_record_attachments_medical_record_id_idx").on(
      t.medicalRecordId,
    ),
  }),
);

// 血液検査画像の Vision LLM 解析結果。1 attachment : 1 analysis。
// 再解析時は status / started_at / finished_at / raw_response を update し、
// 関連 blood_test_values は delete-then-insert で全置換 (PR 3 の UI で再解析前に確認)。
export const bloodTestAnalyses = sqliteTable(
  "blood_test_analyses",
  {
    id: text("id").primaryKey(),
    attachmentId: text("attachment_id")
      .notNull()
      .unique()
      .references(() => medicalRecordAttachments.id, { onDelete: "cascade" }),
    status: text("status", {
      enum: ["pending", "running", "succeeded", "failed"],
    }).notNull(),
    modelName: text("model_name").notNull(),
    startedAt: text("started_at"),
    finishedAt: text("finished_at"),
    errorMessage: text("error_message"),
    rawResponse: text("raw_response"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => ({
    attachmentIdIdx: index("blood_test_analyses_attachment_id_idx").on(t.attachmentId),
  }),
);

export const bloodTestValues = sqliteTable(
  "blood_test_values",
  {
    id: text("id").primaryKey(),
    analysisId: text("analysis_id")
      .notNull()
      .references(() => bloodTestAnalyses.id, { onDelete: "cascade" }),
    itemCode: text("item_code").notNull(),
    itemLabel: text("item_label").notNull(),
    unit: text("unit"),
    valueText: text("value_text").notNull(),
    valueNumeric: real("value_numeric"),
    refLow: real("ref_low"),
    refHigh: real("ref_high"),
    refText: text("ref_text"),
    flag: text("flag", {
      enum: ["normal", "high", "low", "abnormal", "unknown"],
    }).notNull(),
    notes: text("notes"),
    rowIndex: integer("row_index").notNull(),
    reviewed: integer("reviewed", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => ({
    analysisIdIdx: index("blood_test_values_analysis_id_idx").on(t.analysisId),
  }),
);

// 猫毎の定期タスク (薬・通院・グルーミング等)。space_id を直接持ち、対象猫は
// cat_task_cats で多対多。recurrence_type に応じて recurrence_value の意味が変わる
// (daily / once は NULL、interval_days / interval_months は >= 1)。
export const catTasks = sqliteTable(
  "cat_tasks",
  {
    id: text("id").primaryKey(),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    recurrenceType: text("recurrence_type", {
      enum: ["daily", "interval_days", "interval_months", "once"],
    }).notNull(),
    recurrenceValue: integer("recurrence_value"),
    startDate: text("start_date").notNull(),
    endDate: text("end_date"),
    notes: text("notes"),
    archivedAt: text("archived_at"),
    createdBy: text("created_by").references(() => users.id),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => ({
    spaceIdIdx: index("cat_tasks_space_id_idx").on(t.spaceId),
  }),
);

export const catTaskCats = sqliteTable(
  "cat_task_cats",
  {
    taskId: text("task_id")
      .notNull()
      .references(() => catTasks.id, { onDelete: "cascade" }),
    catId: text("cat_id")
      .notNull()
      .references(() => cats.id, { onDelete: "cascade" }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.taskId, t.catId] }),
    catIdIdx: index("cat_task_cats_cat_id_idx").on(t.catId),
  }),
);

// (task_id, cat_id, due_date) UNIQUE で「同じ日に同じタスクを同じ猫で複数回完了」を弾く。
// チェック取り消しは行削除で表現する (履歴を残さず undo を即時化)。
export const catTaskCompletions = sqliteTable(
  "cat_task_completions",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => catTasks.id, { onDelete: "cascade" }),
    catId: text("cat_id")
      .notNull()
      .references(() => cats.id, { onDelete: "cascade" }),
    dueDate: text("due_date").notNull(),
    completedAt: text("completed_at").notNull(),
    completedBy: text("completed_by").references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => ({
    taskCatDueUniq: uniqueIndex("cat_task_completions_task_cat_due_uniq").on(
      t.taskId,
      t.catId,
      t.dueDate,
    ),
    taskDueIdx: index("cat_task_completions_task_due_idx").on(t.taskId, t.dueDate),
  }),
);

// 登録 batch (worker/spaces/registration.ts) が生の D1 に bind するための行の型。
export type NewUser = typeof users.$inferInsert;
export type NewCredential = typeof credentials.$inferInsert;

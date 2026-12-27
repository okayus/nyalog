import { useEffect, useRef, useState } from "react";
import {
  type CatTask,
  type TaskHistoryEntry,
  completeTask,
  listTaskHistory,
  uncompleteTask,
} from "../api";
import { toDateOnly, todayDateOnly } from "../local-date";
import { ErrorText } from "./ErrorText";
import { completionLabel, dayLabel, groupByMonth, monthLabel } from "./task-history-display";

type Props = { task: CatTask; onBack: () => void };

// 1 ページぶんの予定日の数。毎日のタスクで 1 か月、3 日ごとのタスクで 3 か月。
const PAGE_SIZE = 30;

function entryKey(entry: TaskHistoryEntry): string {
  return `${entry.dueDate}|${entry.cat.id}`;
}

export function TaskHistoryView({ task, onBack }: Props) {
  const [entries, setEntries] = useState<TaskHistoryEntry[]>([]);
  const [nextTo, setNextTo] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // 送信中のチェックは 1 件ずつ独立に持つ。未チェックを続けて付けるときに、前の応答を待たせない。
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(new Set());
  const [undoTarget, setUndoTarget] = useState<TaskHistoryEntry | null>(null);
  const undoDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let cancelled = false;
    // アーカイブした後の予定日は、やらなくて当然なので未チェックとして並べない。
    const to = task.archivedAt ? toDateOnly(new Date(task.archivedAt)) : todayDateOnly();
    (async () => {
      const result = await listTaskHistory(task.id, { to, limit: PAGE_SIZE });
      if (cancelled) return;
      setLoading(false);
      if (result.isErr()) {
        setError(result.error.message);
        return;
      }
      setEntries(result.value.entries);
      setNextTo(result.value.nextTo);
    })();
    return () => {
      cancelled = true;
    };
  }, [task]);

  async function handleLoadMore(to: string) {
    setError(null);
    setLoading(true);
    const result = await listTaskHistory(task.id, { to, limit: PAGE_SIZE });
    setLoading(false);
    if (result.isErr()) {
      setError(result.error.message);
      return;
    }
    const page = result.value;
    setEntries((prev) => [...prev, ...page.entries]);
    setNextTo(page.nextTo);
  }

  function setBusy(key: string, busy: boolean) {
    setBusyKeys((prev) => {
      const next = new Set(prev);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  function setCompletion(key: string, completion: TaskHistoryEntry["completion"]) {
    setEntries((prev) => prev.map((e) => (entryKey(e) === key ? { ...e, completion } : e)));
  }

  async function check(entry: TaskHistoryEntry) {
    const key = entryKey(entry);
    setError(null);
    setBusy(key, true);
    // 実際にやった時刻は分からないので、チェックを付けた時刻を残す。
    const result = await completeTask(task.id, {
      catId: entry.cat.id,
      dueDate: entry.dueDate,
      completedAt: new Date().toISOString(),
    });
    setBusy(key, false);
    if (result.isErr()) {
      setError(result.error.message);
      return;
    }
    setCompletion(key, result.value);
  }

  async function uncheck(entry: TaskHistoryEntry) {
    if (entry.completion === null) return;
    const key = entryKey(entry);
    setError(null);
    setBusy(key, true);
    const result = await uncompleteTask(task.id, entry.completion.id);
    setBusy(key, false);
    if (result.isErr()) {
      setError(result.error.message);
      return;
    }
    setCompletion(key, null);
  }

  // 外すと行ごと消えて完了時刻が戻らないので、付けるときと違って確認を挟む。
  function handleToggle(entry: TaskHistoryEntry) {
    if (busyKeys.has(entryKey(entry))) return;
    if (entry.completion === null) {
      check(entry);
      return;
    }
    setUndoTarget(entry);
    undoDialogRef.current?.showModal();
  }

  function handleConfirmUndo() {
    undoDialogRef.current?.close();
    if (undoTarget !== null) uncheck(undoTarget);
  }

  return (
    <section>
      <header className="section-header">
        <h2 tabIndex={-1} data-view-heading>
          {task.title} の履歴
        </h2>
        <button type="button" className="link-button" onClick={onBack}>
          ← 戻る
        </button>
      </header>

      {error ? <ErrorText>{`エラー: ${error}`}</ErrorText> : null}

      {!loading && error === null && entries.length === 0 ? <p>まだ予定日がありません</p> : null}

      {groupByMonth(entries).map(({ month, days }) => (
        <section key={month}>
          <h3>{monthLabel(month)}</h3>
          <ul className="task-history-list">
            {days.map((day) => (
              <li key={day.dueDate} className="task-card">
                <time dateTime={day.dueDate}>{dayLabel(day.dueDate)}</time>
                <ul className="task-cat-chips">
                  {day.entries.map((entry) => {
                    const busy = busyKeys.has(entryKey(entry));
                    return (
                      <li
                        key={entry.cat.id}
                        className="task-cat-chip"
                        data-cat-theme={entry.cat.themeColor}
                        data-busy={busy ? "true" : undefined}
                      >
                        <label>
                          <input
                            type="checkbox"
                            checked={entry.completion !== null}
                            aria-busy={busy}
                            onChange={() => handleToggle(entry)}
                          />
                          {/* 同じ猫のチェックボックスが並ぶので、名前に日付を含めて区別する。 */}
                          <span className="visually-hidden">{dayLabel(day.dueDate)}</span>
                          <span>{entry.cat.name}</span>
                          {busy ? (
                            <small aria-hidden="true">⏳</small>
                          ) : entry.completion ? (
                            <small>
                              {completionLabel(entry.dueDate, entry.completion.completedAt)}
                            </small>
                          ) : null}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {nextTo !== null ? (
        <button
          type="button"
          onClick={() => handleLoadMore(nextTo)}
          disabled={loading}
          aria-busy={loading}
        >
          {loading ? "読み込み中…" : "もっと見る"}
        </button>
      ) : null}

      <dialog
        ref={undoDialogRef}
        closedby="any"
        className="confirm-popover"
        aria-labelledby="undo-check-message"
      >
        <p id="undo-check-message">
          {undoTarget !== null
            ? `${dayLabel(undoTarget.dueDate)} ${undoTarget.cat.name} のチェックを外しますか？ 完了時刻の記録も消えます。`
            : null}
        </p>
        <div className="confirm-popover-actions">
          <button type="button" onClick={() => undoDialogRef.current?.close()}>
            キャンセル
          </button>
          <button type="button" onClick={handleConfirmUndo}>
            外す
          </button>
        </div>
      </dialog>
    </section>
  );
}

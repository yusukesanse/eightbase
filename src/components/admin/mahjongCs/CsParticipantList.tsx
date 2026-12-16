"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { rebalanceEntries, waitlistPosition } from "@/lib/mahjongCsEntry";
import { kanaIncludes } from "@/lib/kana";
import type { MahjongCsEntry, MahjongCsEvent } from "@/types/mahjong";
import { MAHJONG_CS_RULES, type GameCsRules } from "@/lib/gameCsRules";
import { csButton, csPrimary } from "./CsCreateForm";

// 受付日時を日本時間の表示用文字列に整える。
export const displayDate = (value: string) =>
  new Date(value).toLocaleString("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

type Candidate = { lineUserId: string; displayName: string; pictureUrl: string };

// 受付中・締切後に共通の参加者一覧と、取り消し・管理者による追加の確認を表示する。
export default function CsParticipantList({ event, onChanged, onError, disabled = false, rules }: {
  event: MahjongCsEvent;
  onChanged: () => void;
  onError: (message: string | null) => void;
  disabled?: boolean;
  rules?: GameCsRules;
}) {
  const r = rules ?? MAHJONG_CS_RULES;
  const third = r.tierLabels[2];
  const filters = ["すべて", "優先枠", third, "キャンセル待ち"];
  const tierStyles: Record<string, string> = {
    [r.tierLabels[0]]: "bg-yellow-100 text-yellow-700",
    [r.tierLabels[1]]: "bg-sky-100 text-sky-700",
    [third]: "bg-orange-50 text-orange-600",
  };
  const [filter, setFilter] = useState("すべて");
  const [removeEntry, setRemoveEntry] = useState<MahjongCsEntry | null>(null);
  const [removing, setRemoving] = useState(false);
  const restoreRemoveFocus = useRef(false);
  const removeTrigger = useRef<HTMLButtonElement | null>(null);
  const removeDialog = useRef<HTMLDivElement | null>(null);
  const cancelRemove = useRef<HTMLButtonElement | null>(null);
  const [removePosition, setRemovePosition] = useState({ top: 0, left: 0 });

  function closeRemove(restoreFocus = true) {
    restoreRemoveFocus.current = restoreFocus;
    setRemoveEntry(null);
  }

  useLayoutEffect(() => {
    if (!removeEntry) return;
    const position = () => {
      const trigger = removeTrigger.current;
      const dialog = removeDialog.current;
      if (!trigger?.isConnected || !dialog) return;
      const rect = trigger.getBoundingClientRect();
      const height = dialog.getBoundingClientRect().height;
      const width = dialog.getBoundingClientRect().width;
      const top = rect.bottom + 8 + height <= window.innerHeight - 8
        ? rect.bottom + 8 : rect.top - height - 8;
      setRemovePosition({
        top: Math.max(8, Math.min(top, window.innerHeight - height - 8)),
        left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
      });
    };
    position();
    cancelRemove.current?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [removeEntry]);

  useEffect(() => {
    if (!removeEntry) return;
    const outside = (e: PointerEvent) => {
      if (!removing && !removeDialog.current?.contains(e.target as Node)
        && e.target !== removeTrigger.current) closeRemove(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !removing) {
        e.preventDefault();
        closeRemove();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [removeEntry, removing]);

  useEffect(() => {
    setRemoveEntry(null);
  }, [event.csEventId, event.entries, filter]);
  // 管理者による追加（締切・参加資格は見ないが、定員は守る）。候補は開いたときに1回だけ読む。
  const [addOpen, setAddOpen] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const [addTarget, setAddTarget] = useState<Candidate | null>(null);
  const [adding, setAdding] = useState(false);
  const busy = disabled || removing || adding;
  useLayoutEffect(() => {
    if (!removeEntry && !busy && restoreRemoveFocus.current) {
      restoreRemoveFocus.current = false;
      if (removeTrigger.current?.isConnected) removeTrigger.current.focus();
    }
  }, [removeEntry, busy]);
  const entries = [...(event.entries ?? [])].sort(
    (a, b) => Date.parse(a.enteredAt) - Date.parse(b.enteredAt) || a.lineUserId.localeCompare(b.lineUserId),
  );
  const priority = new Set(event.priorityUserIds ?? []);

  const stateOf = new Map(entries.map((e) => [e.lineUserId, e.state]));
  // サーバーの addEntry と同じ判定: いちばん後ろに足して並べ直し、本人が確定になり、確定していた人が誰も落ちないか。
  const canAdd = (id: string) => {
    const confirmed = new Set(rebalanceEntries([...entries, {
      lineUserId: id, displayName: "", tier: third, rank: 0, enteredAt: "9999-12-31T00:00:00Z", state: "confirmed",
    }], {
      capacity: event.capacity ?? 0, priorityUserIds: event.priorityUserIds ?? [],
      phase: event.status === "entry" ? "entry" : "closed",
    }).filter((e) => e.state === "confirmed").map((e) => e.lineUserId));
    return confirmed.has(id) && entries.every((e) => e.state !== "confirmed" || confirmed.has(e.lineUserId));
  };
  const hasSeat = canAdd(""); // 一般枠の空き
  // 受付中は、未表明の優先枠の本人なら一般枠が満員でも追加できる（その人の席は空けてある）。
  const canOpen = hasSeat || (event.status === "entry" && [...priority].some((id) => !stateOf.has(id)));
  // 追加できる人がいなくなったら閉じる（空きができたとき勝手に開かないように）。
  useEffect(() => {
    if (!canOpen) setAddOpen(false);
  }, [canOpen]);
  const candidateResults = addQuery.trim()
    ? (candidates ?? []).filter((c) => kanaIncludes(c.displayName, addQuery)).slice(0, 8)
    : [];

  // 参加者の取り消し・追加を送る。成功、または状態がずれていた（404・409）ときは一覧を取り直す。
  async function patchEntry(action: "removeEntry" | "addEntry", lineUserId: string) {
    onError(null);
    try {
      const res = await fetch(`/api/admin/${r.game}/cs/${event.csEventId}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, lineUserId }),
      });
      const data = await res.json();
      if (!res.ok) {
        onError(data.error ?? "更新に失敗しました");
        if (res.status === 404 || res.status === 409) onChanged();
      } else {
        onChanged();
      }
    } catch {
      onError("更新に失敗しました");
    }
  }

  async function remove() {
    if (!removeEntry || busy) return;
    setRemoving(true);
    await patchEntry("removeEntry", removeEntry.lineUserId);
    setRemoving(false);
    closeRemove();
  }

  async function add() {
    if (!addTarget) return;
    setAdding(true);
    await patchEntry("addEntry", addTarget.lineUserId);
    setAdding(false);
    setAddTarget(null);
    setAddQuery("");
  }

  async function toggleAdd() {
    setAddOpen(!addOpen);
    setAddTarget(null);
    if (addOpen || candidates) return;
    setCandidates([]);
    setCandidatesLoading(true);
    try {
      const res = await fetch("/api/admin/games/participants", { credentials: "same-origin" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error);
      setCandidates(Array.isArray(data.participants) ? data.participants : []);
    } catch (e) {
      setCandidates(null); // 次に開いたときに読み直す
      onError((e instanceof Error && e.message) || "候補の取得に失敗しました");
    } finally {
      setCandidatesLoading(false);
    }
  }

  return (
    <section className="space-y-4 min-w-0 text-[#231714]">
      {removeEntry && createPortal(
        <div
          ref={removeDialog}
          role="dialog"
          aria-label="参加者の取り消し確認"
          aria-describedby="cs-remove-description"
          className="fixed z-50 w-80 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-xl border border-orange-200 bg-orange-50 p-4 space-y-3 shadow-lg text-[#231714]"
          style={removePosition}
        >
          <p id="cs-remove-description" className="text-xs break-words">{removeEntry.displayName}さんを参加者から外しますか？</p>
          <div className="flex gap-2">
            <button disabled={busy} className={csPrimary} onClick={remove}>
              外す
            </button>
            <button ref={cancelRemove} disabled={busy} className={csButton} onClick={() => closeRemove()}>
              キャンセル
            </button>
          </div>
        </div>,
        document.body,
      )}
      <div className="flex items-center gap-2">
        <button className={csButton} aria-expanded={addOpen && canOpen} disabled={busy || !canOpen} onClick={toggleAdd}>
          ＋ 参加者を追加
        </button>
        {!hasSeat && <p className="text-xs">定員に達しています</p>}
      </div>
      {addOpen && canOpen && (
        <div className="rounded-xl border border-[#231714]/10 bg-white p-4 space-y-3">
          <p className="text-xs">
            アプリの利用者を参加確定として追加します。締切・参加資格に関係なく追加できますが、定員は超えられません。
          </p>
          {addTarget ? (
            <div className="rounded-xl border border-orange-200 bg-orange-50 p-4 space-y-3">
              <p className="text-xs">
                {addTarget.displayName}さんを参加確定として追加しますか？（締切・参加資格に関係なく追加されます）
              </p>
              <div className="flex gap-2">
                <button disabled={busy} className={csPrimary} onClick={add}>
                  追加する
                </button>
                <button disabled={busy} className={csButton} onClick={() => setAddTarget(null)}>
                  キャンセル
                </button>
              </div>
            </div>
          ) : (
            <>
              <input
                type="text"
                value={addQuery}
                onChange={(e) => setAddQuery(e.target.value)}
                placeholder="名前で検索（ひらがな・カタカナ可）"
                className="w-full rounded-lg border border-[#231714]/10 px-3 py-2 text-sm"
              />
              {candidatesLoading ? (
                <p className="text-xs">候補を読み込み中…</p>
              ) : candidateResults.length > 0 ? (
                <ul className="rounded-lg border border-[#231714]/10 divide-y divide-[#231714]/5">
                  {candidateResults.map((c) => {
                    const state = stateOf.get(c.lineUserId);
                    const addable = canAdd(c.lineUserId);
                    return (
                      <li key={c.lineUserId} className="flex items-center gap-2 px-3 py-2 text-xs">
                        <span className="min-w-0 flex-1 truncate font-bold">{c.displayName}</span>
                        {state && <span>{state === "confirmed" ? "参加確定" : "キャンセル待ち"}</span>}
                        {!state && !hasSeat && addable && <span>優先枠</span>}
                        <button
                          disabled={busy || !!state || !addable}
                          className={csButton}
                          aria-label={`${c.displayName}さんを追加`}
                          onClick={() => setAddTarget(c)}
                        >
                          追加
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                addQuery.trim() && <p className="text-xs">該当する候補はいません。</p>
              )}
            </>
          )}
        </div>
      )}
      <h3 className="text-sm font-bold">参加表明者一覧</h3>
      <div className="flex flex-wrap gap-2">
        {filters.map((value) => (
          <button
            key={value}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
            className={`${csButton} ${filter === value ? "bg-[#B0E401]/20" : "bg-white"}`}
          >
            {value}
          </button>
        ))}
      </div>
      <div className="overflow-x-auto max-w-full bg-white rounded-xl border border-[#231714]/10">
        <table className="w-full text-xs whitespace-nowrap">
          <thead>
            <tr className="border-b border-[#231714]/10">
              {["名前", "リーグ", "状態", "表明日時（日本時間）", "操作"].map((label) => (
                <th
                  key={label}
                  className="text-left p-3"
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries
              .filter(
                (e) =>
                  filter === "すべて" ||
                  (filter === "優先枠"
                    ? priority.has(e.lineUserId)
                    : filter === third
                      ? !priority.has(e.lineUserId)
                      : e.state === "waitlisted"),
              )
              .map((entry) => (
                <tr
                  key={entry.lineUserId}
                  className="border-b border-[#231714]/5"
                >
                  <td className="p-3">{entry.displayName}</td>
                  <td className="p-3">
                    <span className={`rounded-full px-2 py-1 font-bold ${tierStyles[entry.tier]}`}>
                      {entry.tier}
                    </span>
                  </td>
                  <td className="p-3">
                    {entry.state === "confirmed"
                      ? entry.adminAdded ? "参加確定（管理者追加）" : "参加確定"
                      : `キャンセル待ち${waitlistPosition(event.entries ?? [], entry.lineUserId)}番目`}
                  </td>
                  <td className="p-3">{displayDate(entry.enteredAt)}</td>
                  <td className="p-3">
                    <button
                      disabled={busy}
                      className={csButton}
                      aria-label={`${entry.displayName}さんを外す`}
                      aria-haspopup="dialog"
                      aria-expanded={removeEntry?.lineUserId === entry.lineUserId}
                      onClick={(e) => {
                        removeTrigger.current = e.currentTarget;
                        setRemoveEntry(entry);
                      }}
                    >
                      外す
                    </button>
                  </td>
                </tr>
              ))}
            {entries.length === 0 && (
              <tr>
                <td
                  colSpan={5}
                  className="p-4 text-center"
                >
                  参加表明者はまだいません
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

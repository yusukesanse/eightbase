"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams } from "next/navigation";
import type { MahjongCsEvent, MahjongCsMatch } from "@/types";
import { hasResult, ticketLabel } from "@/lib/mahjongCsBracket";
import { HANCHAN_MAX, hanchanCountOf } from "@/lib/gameCs/mahjongHanchan";
import type { GameCsRules } from "@/lib/gameCsRules";
import { legacyPoints } from "@/lib/gameCsMatch";
import { legacyWinRank } from "@/lib/gameCsWinnerMatch";
import CsCreateForm, { csButton } from "./CsCreateForm";
import CsEntryAdminPanel from "./CsEntryAdminPanel";
import CsParticipantList from "./CsParticipantList";
import CsBracketBuilder from "./CsBracketBuilder";

// シーズンのCS一覧と選択した大会の管理画面を表示する（種目の違いは rules だけ）。
export default function GameCsAdminPage({ rules }: { rules: GameCsRules }) {
  const { seasonId } = useParams<{ seasonId: string }>();
  const [events, setEvents] = useState<MahjongCsEvent[]>([]);
  // undefined = 初回は最新を選択、null = 新規作成。
  const [selectedId, setSelectedId] = useState<string | null | undefined>(undefined);
  const [activeSeasonId, setActiveSeasonId] = useState<string | null>(null);
  const [priorityPreviewCount, setPriorityPreviewCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<"resetBracket" | "delete" | null>(null);
  const [editMatch, setEditMatch] = useState<MahjongCsMatch | null>(null);
  // 半荘の回数の変更は、選んだ瞬間に送らず確認をはさむ（押し間違い防止。申告が入っている卓は申告が消える）
  const [hanchanAsk, setHanchanAsk] = useState<{ matchId: string; label: string; count: number; reported: boolean } | null>(null);
  // 半荘の回数の入力途中の値（卓ごと）。Enter か「変更」で確認を出すまで送らない
  const [hanchanDraft, setHanchanDraft] = useState<Record<string, string>>({});
  const clearHanchanDraft = (matchId: string) => setHanchanDraft(({ [matchId]: _dropped, ...rest }) => rest);
  const selected = events.find((event) => event.csEventId === selectedId) ?? null;
  const legacy = selected !== null && selected.capacity === undefined;
  // 勝った人を申告する種目（ビリヤード）。点数は出さず 勝ち／負け で出す
  const byWinner = rules.report === "winner";

  const fetchEvents = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/${rules.game}/cs?seasonId=${encodeURIComponent(seasonId)}`, {
        credentials: "same-origin",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "取得に失敗しました");
      setActiveSeasonId(data.activeSeasonId ?? null);
      setEvents(data.events ?? []);
      setPriorityPreviewCount(data.priorityPreviewCount ?? 0);
      setSelectedId((id) => (id === undefined ? (data.events?.[0]?.csEventId ?? null) : id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "取得に失敗しました");
    } finally {
      setLoading(false);
    }
  }, [seasonId, rules.game]);
  useEffect(() => {
    void fetchEvents();
  }, [fetchEvents]);

  // 麻雀だけ: 試合ごとの半荘の回数（進行中・確定前の試合だけ。申告が入っていれば、その卓の申告は消える）
  async function setHanchan(matchId: string, count: number, clear: boolean) {
    if (!selected) return;
    setHanchanAsk(null);
    clearHanchanDraft(matchId);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/${rules.game}/cs/${selected.csEventId}/fix`, {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        // clear＝「入っている申告が消えます」を確かめた。画面が古くて確かめていない申告は、サーバーが消さずに断る
        body: JSON.stringify({ action: "setHanchan", matchId, count, ...(clear ? { clear: true } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? "更新に失敗しました");
      await fetchEvents();
    } catch {
      setError("更新に失敗しました");
    } finally {
      setBusy(false);
    }
  }

  async function performAction() {
    if (!selected || !confirmation || (legacy && confirmation !== "delete")) return;
    setBusy(true);
    setError(null);
    try {
      const suffix = confirmation === "resetBracket" ? "/fix" : "";
      const res = await fetch(`/api/admin/${rules.game}/cs/${selected.csEventId}${suffix}`, {
        method: confirmation === "delete" ? "DELETE" : "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        ...(confirmation === "resetBracket"
          ? { body: JSON.stringify({ action: "resetBracket" }) }
          : {}),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "更新に失敗しました");
        if (res.status === 404 || res.status === 409) await fetchEvents();
      } else {
        setError(null);
        if (confirmation === "delete") setSelectedId(undefined);
        await fetchEvents();
      }
    } catch {
      setError("更新に失敗しました");
    } finally {
      setBusy(false);
      setConfirmation(null);
    }
  }

  if (loading)
    return (
      <div className="flex items-center justify-center h-40">
        <div className="w-6 h-6 border-2 border-gray-300 border-t-gray-800 rounded-full animate-spin" />
      </div>
    );

  return (
    <div className="p-4 sm:p-8 space-y-6 min-w-0 max-w-full">
      {error && (
        <div
          role="alert"
          className="rounded-lg bg-red-50 p-3 text-xs text-red-600"
        >
          {error}
          <button
            onClick={() => {
              setError(null);
              void fetchEvents();
            }}
            className="ml-3 underline"
          >
            再取得
          </button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {events.map((event) => (
          <button
            key={event.csEventId}
            disabled={busy}
            onClick={() => {
              setSelectedId(event.csEventId);
              setConfirmation(null);
              setError(null);
              setEditMatch(null);
            }}
            className={`max-w-full break-words px-3 py-1.5 text-xs font-medium rounded-lg border ${
              selectedId === event.csEventId
                ? "bg-[#231714] text-white border-[#231714]"
                : "bg-white text-[#231714]/80 border-[#231714]/10"
            }`}
          >
            {event.name}（{event.eventDate}）
          </button>
        ))}
        {seasonId === activeSeasonId ? (
          <button
            disabled={busy}
            className={csButton}
            onClick={() => {
              setSelectedId(null);
              setConfirmation(null);
              setError(null);
            }}
          >
            新しいCSを作る
          </button>
        ) : (
          <p className="text-xs text-[#231714]/80">CSの作成は現在のシーズンでだけできます</p>
        )}
      </div>
      {!selected && seasonId === activeSeasonId && (
        <CsCreateForm
          rules={rules}
          priorityPreviewCount={priorityPreviewCount}
          onCreated={(event) => {
            setError(null);
            setEvents((previous) => [event, ...previous]);
            setSelectedId(event.csEventId);
            void fetchEvents();
          }}
        />
      )}
      {selected && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-[#231714] break-words">{selected.name}</h2>
              <p className="text-xs text-[#231714]/85 mt-0.5">
                {selected.eventDate}・
                {legacy
                  ? "旧形式（閲覧のみ）"
                  : {
                      entry: "参加受付中",
                      closed: "編成中",
                      running: "進行中",
                      finished: "終了",
                      setup: "準備中",
                    }[selected.status]}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
                {!legacy && (selected.status === "running" || selected.status === "finished") && (
                  <button
                    disabled={busy}
                    className={csButton}
                    onClick={() => {
                      setError(null);
                      setConfirmation("resetBracket");
                    }}
                  >
                    編成に戻す
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setConfirmation("delete");
                  }}
                  className={
                    "px-3 py-2 text-xs font-medium text-red-500 border border-red-200 " +
                    "rounded-lg disabled:opacity-50"
                  }
                >
                  削除
                </button>
              </div>
          </div>
          {confirmation && (!legacy || confirmation === "delete") && (
            <div className="rounded-xl border border-orange-200 bg-orange-50 p-4 space-y-3">
              <p className="text-xs">
                {confirmation === "resetBracket"
                  ? "編成に戻すと、記録済みの結果は消えます。"
                  : "このCSを削除しますか？"}
              </p>
              <div className="flex gap-2">
                <button
                  disabled={busy}
                  className={csButton}
                  onClick={performAction}
                >
                  {confirmation === "resetBracket" ? "編成に戻す" : "削除する"}
                </button>
                <button
                  disabled={busy}
                  className={csButton}
                  onClick={() => setConfirmation(null)}
                >
                  キャンセル
                </button>
              </div>
            </div>
          )}
          {!legacy && selected.status === "entry" && (
            <CsEntryAdminPanel
              key={selected.csEventId}
              rules={rules}
              event={selected}
              onChanged={fetchEvents}
              onError={setError}
            />
          )}
          {!legacy && selected.status === "closed" && (
            <>
              <CsParticipantList
                key={selected.csEventId}
                rules={rules}
                event={selected}
                onChanged={fetchEvents}
                onError={setError}
              />
              <CsBracketBuilder
                rules={rules}
                event={selected}
                onChanged={fetchEvents}
                onError={setError}
              />
            </>
          )}
          {(legacy || selected.status === "running" || selected.status === "finished") && (
            <>
              {selected.championId && (
                <div
                  className={
                    "bg-gradient-to-r from-yellow-50 to-white border border-yellow-300 " +
                    "rounded-xl p-4 text-center"
                  }
                >
                  <div className="text-xs text-yellow-700 font-medium">優勝</div>
                  <div className="text-lg font-bold text-[#231714] mt-1 break-words">
                    {selected.entrants.find((e) => e.lineUserId === selected.championId)
                      ?.displayName ?? "—"}
                  </div>
                </div>
              )}
              {/* ブラケット */}
              <section className="space-y-5">
                {/* 申告の状況は開いた時点の値。自動では取り直さない（一覧の取得はリーグ順位も読むので、定期的には呼ばない）。見たいときに押す */}
                {selected.status === "running" && (
                  <button disabled={busy} className={csButton} onClick={() => void fetchEvents()}>申告の状況を最新にする</button>
                )}
                {selected.rounds.length === 0 ? (
                  <div
                    className={
                      "bg-white rounded-xl border border-[#231714]/10 p-8 text-center " +
                      "text-sm text-[#231714]/80"
                    }
                  >
                    まだトーナメントが生成されていません
                  </div>
                ) : (
                  selected.rounds.map((round, ri) => (
                    <div key={ri}>
                      <div className="text-xs font-bold text-[#231714]/85 mb-2">
                        {round.label}
                        {byWinner
                          ? round.type !== "final" && round.type !== "third" && "（勝者が通過）"
                          : round.type !== "final"
                            && new Set(round.matches.map((m) => m.advanceCount ?? round.advanceCount)).size <= 1
                            && `（各卓 上位${round.matches[0]?.advanceCount ?? round.advanceCount}名通過）`}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {round.matches.map((m) => {
                          // 進行中で席が全部埋まった申告待ちの卓は、誰が申告済みかを出す（どの卓の誰で止まっているかを GM が見て分かるように）。
                          // 申告済みの判定は種目で違う: 勝った人を申告する種目は claims、ダーツの3ゲームは dartsGames、ほかは points（半荘が複数の卓はその合計）
                          const progress = !legacy && selected.status === "running" && m.status === "reporting" && m.players.length === (m.seats ?? []).length;
                          const reported = (p: MahjongCsMatch["players"][number]) =>
                            (byWinner ? m.claims?.[p.lineUserId] != null : p.points != null || p.dartsGames != null);
                          const present = m.players.filter((p) => !p.absent);
                          const reportedCount = present.filter(reported).length;
                          // 麻雀: 全員が申告済みなのに確定していない＝持ち点の合計が合わず、サーバーが確定しなかった（「申告 4/4」のままだと止まった理由が分からない）
                          const totalMismatch = rules.game === "mahjong" && present.length > 0 && reportedCount === present.length;
                          return (
                          <div
                            key={m.matchId}
                            className={`bg-white rounded-xl border p-4 ${
                              m.status === "disputed" ? "border-red-400" : "border-[#231714]/10"
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                              <span className="text-sm font-bold text-[#231714] break-words min-w-0">
                                {m.label}
                                {!byWinner && round.type !== "final" && m.advanceCount != null && m.advanceCount !== round.advanceCount
                                  ? `（上位${m.advanceCount}名通過）` : ""}
                              </span>
                              <div className="flex items-center gap-2">
                                {/* 欠席で確定した卓に、本人が「来ていた」と申請している（同卓の人の承認待ち） */}
                                {m.redoRequest && (
                                  <span className="inline-flex rounded-full bg-orange-50 px-2 py-0.5 text-xs font-bold text-orange-600">
                                    欠席の申請中（{selected.entrants.find((e) => e.lineUserId === m.redoRequest?.lineUserId)?.displayName ?? "不明"}）
                                  </span>
                                )}
                                <span
                                  className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                                    m.status === "completed"
                                      ? "bg-[#B0E401]/20 text-[#231714]"
                                      : m.status === "disputed"
                                        ? "bg-red-50 text-red-600 font-bold"
                                        : "bg-orange-50 text-orange-600"
                                  }`}
                                >
                                  {m.status === "completed"
                                    ? "確定"
                                    : m.status === "disputed"
                                      ? "確認待ち"
                                      : m.status === "tiebreak"
                                        ? `${rules.tiebreakLabel}待ち`
                                        : progress
                                          ? totalMismatch ? "合計が合いません" : `申告 ${reportedCount}/${present.length}`
                                          : "結果待ち"}
                                </span>
                                {/* 札の席が全部埋まった卓だけ（麻雀は4席） */}
                                {!legacy && m.players.length === (m.seats ?? []).length && (
                                  <button
                                    onClick={() => {
                                      setError(null);
                                      setEditMatch(m);
                                    }}
                                    className={
                                      "px-2 py-1 text-xs font-medium text-[#231714]/80 border " +
                                      "border-[#231714]/10 rounded-lg hover:bg-gray-50"
                                    }
                                  >
                                    {m.status === "completed" ? "修正" : "結果入力"}
                                  </button>
                                )}
                              </div>
                            </div>
                            {rules.game === "mahjong" && !legacy && (selected.status === "running" || hanchanCountOf(m) > 1) && (() => {
                              const locked = busy || selected.status !== "running" || m.status === "completed";
                              const text = hanchanDraft[m.matchId] ?? String(hanchanCountOf(m));
                              // 1〜HANCHAN_MAX の整数で、今と違うときだけ変更できる（空・小数・1未満は送らない）
                              const count = /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= HANCHAN_MAX && Number(text) !== hanchanCountOf(m) ? Number(text) : null;
                              const ask = () => {
                                if (!locked && count != null) setHanchanAsk({ matchId: m.matchId, label: m.label, count, reported: hasResult(m) });
                              };
                              return (
                                <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-[#231714]/85">
                                  <label className="flex items-center gap-2">
                                    半荘の回数
                                    <input
                                      type="number" inputMode="numeric" min={1} max={HANCHAN_MAX} step={1}
                                      aria-label={`${m.label}の半荘の回数`}
                                      className="w-16 rounded-lg border border-[#231714]/20 bg-white px-2 py-1 text-sm text-[#231714] disabled:bg-gray-100"
                                      value={text}
                                      disabled={locked}
                                      onChange={(e) => setHanchanDraft((d) => ({ ...d, [m.matchId]: e.target.value }))}
                                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); ask(); } }}
                                    />
                                    回
                                  </label>
                                  <button type="button" aria-label={`${m.label}の半荘の回数を変更`} disabled={locked || count == null} className={csButton} onClick={ask}>変更</button>
                                  {selected.status === "running" && m.status === "completed" && <span className="text-[#231714]/60">確定済みの試合は変えられません</span>}
                                </div>
                              );
                            })()}
                            {hanchanAsk?.matchId === m.matchId && (
                              <div className="mb-2 space-y-3 rounded-xl border border-orange-200 bg-orange-50 p-4">
                                <p className="text-xs">
                                  {hanchanAsk.reported
                                    ? `入っている申告が消えます。${hanchanAsk.label}を半荘${hanchanAsk.count}回に変えますか？`
                                    : `${hanchanAsk.label}を半荘${hanchanAsk.count}回に変えますか？`}
                                </p>
                                <div className="flex gap-2">
                                  <button disabled={busy} className={csButton} onClick={() => void setHanchan(hanchanAsk.matchId, hanchanAsk.count, hanchanAsk.reported)}>変える</button>
                                  <button disabled={busy} className={csButton} onClick={() => { clearHanchanDraft(hanchanAsk.matchId); setHanchanAsk(null); }}>キャンセル</button>
                                </div>
                              </div>
                            )}
                            <div className="space-y-1">
                              {[...m.players]
                                .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))
                                .map((p) => (
                                  <div
                                    key={p.lineUserId}
                                    className="flex items-center justify-between text-sm"
                                  >
                                    <span className="text-[#231714] break-words min-w-0">
                                      {p.displayName}
                                    </span>
                                    <span className="text-xs text-[#231714]/85">
                                      {/* 欠席と、誰が欠席にしたか（同卓の人・前の卓から持ち越し・管理者） */}
                                      {p.absent && `欠席（${p.absentBy === "carried" ? "前の卓から持ち越し"
                                        : `${p.absentBy === "admin" || !p.absentBy ? "管理者"
                                          : selected.entrants.find((e) => e.lineUserId === p.absentBy)?.displayName ?? "同卓の人"}が指定`}） `}
                                      {progress
                                        // 申告待ちの卓: 欠席の人は左の「欠席（…）」だけ。持ち点は分かれば添える（勝敗・ダーツの順位は確定まで出さない）
                                        ? p.absent ? "" : reported(p)
                                          ? `申告済み${!byWinner && p.points != null ? ` ${p.points.toLocaleString()}` : ""}` : "まだ"
                                        : byWinner
                                        ? (() => {
                                            // 旧形式は結果が won にある（rank はリーグのシード順位）
                                            const rank = legacy ? legacyWinRank(p) : p.rank;
                                            return rank === 1 ? "勝ち" : rank === 2 ? "負け" : "—";
                                          })()
                                        : p.rank !== null
                                        ? `${p.rank}位${(() => {
                                            // 旧形式は points ではなくポーカーが chips、ダーツが score に持つ。表示だけ補う
                                            const value = p.points ?? legacyPoints(p);
                                            return value != null ? ` / ${value.toLocaleString()}` : "";
                                          })()}${p.hanchanPoints ? `（${p.hanchanPoints.map((v) => v.toLocaleString()).join("・")}）` : ""}`
                                        : "—"}
                                    </span>
                                  </div>
                                ))}
                              {(m.seats ?? []).map((seat, index) => {
                                if (seat?.kind !== "ticket") return null;
                                const source = selected.rounds
                                  .flatMap((r) => r.matches)
                                  .find((match) => match.matchId === seat.fromMatchId);
                                const winner =
                                  source?.status === "completed"
                                    ? source.players.find((p) => p.rank === seat.place)
                                    : undefined;
                                if (
                                  winner &&
                                  m.players.some((p) => p.lineUserId === winner.lineUserId)
                                )
                                  return null;
                                return (
                                  <p
                                    key={`ticket-${index}`}
                                    className="text-sm text-[#231714]/60"
                                  >
                                    {ticketLabel(selected.rounds, seat.fromMatchId, seat.place, byWinner)}
                                  </p>
                                );
                              })}
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </section>
            </>
          )}
        </>
      )}

      {editMatch && selected && !legacy && (
        <MatchResultModal
          rules={rules}
          csEventId={selected.csEventId}
          match={editMatch}
          onClose={() => setEditMatch(null)}
          onChanged={fetchEvents}
          onSaved={() => {
            setError(null);
            setEditMatch(null);
            fetchEvents();
          }}
        />
      )}
    </div>
  );
}

// 対局の結果を入力・修正して保存する。麻雀は点数と順位、それ以外は scoreLabel の値だけ。

const validScore = (v: string) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 1_000_000;
};

function MatchResultModal({
  rules,
  csEventId,
  match,
  onClose,
  onSaved,
  onChanged,
}: {
  rules: GameCsRules;
  csEventId: string;
  match: MahjongCsMatch;
  onClose: () => void;
  onSaved: () => void;
  onChanged: () => void;
}) {
  const winner = rules.report === "winner";
  const scored = rules.game !== "mahjong" && !winner;
  const [winnerId, setWinnerId] = useState<string | null>(match.players.find((p) => p.rank === 1)?.lineUserId ?? null);
  const [rows, setRows] = useState(
    match.players.map((p) => ({
      lineUserId: p.lineUserId,
      displayName: p.displayName,
      points: p.points != null ? String(p.points) : "",
      rank: p.rank != null ? String(p.rank) : "",
      tiebreak: p.tiebreakPoints?.[0] != null ? String(p.tiebreakPoints[0]) : "",
      // 欠席のまま確定する人（値は入れない）。チェックを外して値を入れれば欠席は外れる
      absent: p.absent === true,
    })),
  );
  const absentIds = rows.filter((r) => r.absent).map((r) => r.lineUserId);
  // 欠席でない人だけ値を入れる
  const here = rows.filter((r) => !r.absent);
  const wasCompleted = match.status === "completed";
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // ponytail: 管理画面から入れられる追加勝負は1回分だけ。2回目が要る卓は利用者側の申告で解消する。
  const [needTiebreak, setNeedTiebreak] = useState(
    scored && (match.status === "tiebreak" || match.players.some((p) => (p.tiebreakPoints?.length ?? 0) > 0)),
  );

  const total = rows.reduce((s, r) => s + (Number(r.points) || 0), 0);
  const is4 = match.players.length === 4;
  // 麻雀の半荘が複数の試合は「持ち点の合計」を入れる（合計と範囲は回数ぶん。保存すると半荘ごとの値は消える）
  const hanchan = rules.game === "mahjong" ? hanchanCountOf(match) : 1;
  const tableTotal = 100000 * hanchan;
  const pointsMax = 200000 * hanchan;

  async function save() {
    setError(null);
    if (winner) {
      if (!winnerId && absentIds.length === 0) return;
    } else if (scored) {
      if (here.some((r) => r.points === "" || !validScore(r.points))) {
        setError(`${rules.scoreLabel}は0〜1,000,000の整数で全員分入力してください`);
        return;
      }
      if (here.some((r) => r.tiebreak !== "" && !validScore(r.tiebreak))) {
        setError(`${rules.tiebreakLabel}は0〜1,000,000の整数で入力してください`);
        return;
      }
    } else {
      if (here.some((r) => r.points === "" || r.rank === "")) {
        setError("全員の点数と順位を入力してください");
        return;
      }
      if (
        here.some(
          (r) =>
            !Number.isInteger(Number(r.points)) ||
            Number(r.points) % 100 !== 0 ||
            Math.abs(Number(r.points)) > pointsMax,
        )
      ) {
        setError(`点数は−${pointsMax.toLocaleString()}〜${pointsMax.toLocaleString()}の範囲で100点単位の整数を入力してください`);
        return;
      }
      // 欠席の人がいる卓は合計を見ない
      if (is4 && absentIds.length === 0 && total !== tableTotal) {
        setError(`合計が ${total.toLocaleString()} 点です（${tableTotal.toLocaleString()}点になる必要があります）`);
        return;
      }
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/${rules.game}/cs/${csEventId}/fix`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(winner ? {
          action: "editMatch", matchId: match.matchId,
          // 片方が欠席なら欠席でない方が勝者（サーバーが決める）
          ...(absentIds.length > 0 ? { absentUserIds: absentIds } : { winnerId }),
        } : {
          action: "editMatch",
          matchId: match.matchId,
          ...(absentIds.length > 0 ? { absentUserIds: absentIds } : {}),
          results: here.map((r) =>
            scored
              ? {
                  lineUserId: r.lineUserId,
                  points: Number(r.points),
                  ...(r.tiebreak ? { tiebreakPoints: [Number(r.tiebreak)] } : {}),
                }
              : { lineUserId: r.lineUserId, points: Number(r.points), rank: Number(r.rank) },
          ),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "保存に失敗しました");
        if (scored && res.status === 400 && String(data.error ?? "").includes("通過の境目が同点です")) {
          setNeedTiebreak(true);
        }
        if (res.status === 404 || res.status === 409) onChanged();
      } else {
        onSaved();
      }
    } catch {
      setError("保存に失敗しました");
    } finally {
      setSaving(false);
    }
  }

  /** 人ごとの「欠席」チェック（欠席のまま確定する。値は入れない） */
  const absentBox = (i: number) => (
    <label className="flex shrink-0 items-center gap-1 text-xs text-[#231714]/85">
      <input
        type="checkbox"
        aria-label={`${rows[i].displayName}を欠席にする`}
        checked={rows[i].absent}
        onChange={(e) => setRow(i, { absent: e.target.checked })}
      />
      欠席
    </label>
  );
  const setRow = (i: number, patch: Partial<(typeof rows)[number]>) =>
    setRows((prev) => prev.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl w-full max-w-md p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-base font-bold text-[#231714] mb-1">
          {match.label} の{wasCompleted ? "結果修正" : "結果入力"}
        </h3>
        <p className="text-xs text-[#231714]/85 mb-2">
          {winner
            ? "勝った人を選んで確定します（2人の申告が食い違った卓・片方が申告しない卓もここで確定できます）"
            : scored
            ? `全員の${rules.scoreLabel}を入力${needTiebreak ? `（同点の人は${rules.tiebreakLabel}の結果も）` : ""}`
            : `${hanchan > 1 ? `持ち点の合計（半荘${hanchan}回）を入力・` : ""}${is4 ? `合計${tableTotal.toLocaleString()}点・` : ""}順位は1〜${match.players.length}を1人ずつ${hanchan > 1 ? "。保存すると、申告された半荘ごとの持ち点は消えます" : ""}`}
        </p>
        {wasCompleted && (
          <div
            className={
              "rounded-lg bg-[#fff4ec] border border-[#f0c9b0] px-3 py-2 text-xs " +
              "font-bold text-[#a1502c] mb-3"
            }
          >
            {"確定済みの試合を修正すると、" +
              "次の卓の勝ち抜け選手が更新されます。" +
              "次の卓に結果が入っている場合は修正できません。"}
          </div>
        )}
        {winner && (
          <div className="space-y-3">
            {/* 2人がそれぞれ誰の勝ちと申告したか（食い違いの確認用） */}
            <div className="space-y-1 text-xs text-[#231714]/85">
              {match.players.map((p) => {
                const claimed = match.players.find((x) => x.lineUserId === match.claims?.[p.lineUserId]);
                return (
                  <p key={p.lineUserId}>
                    {p.displayName} の申告: {claimed ? `${claimed.displayName} の勝ち` : "まだ申告していません"}
                  </p>
                );
              })}
            </div>
            <div className="space-y-2" role="radiogroup" aria-label="勝った人">
              {match.players.map((p) => (
                <label key={p.lineUserId} className="flex items-center gap-2 text-sm font-medium text-[#231714]">
                  <input
                    type="radio"
                    name="cs-winner"
                    aria-label={`${p.displayName} の勝ち`}
                    checked={absentIds.length === 0 && winnerId === p.lineUserId}
                    disabled={absentIds.length > 0}
                    onChange={() => setWinnerId(p.lineUserId)}
                  />
                  <span className="flex-1">{p.displayName} の勝ち</span>
                  {absentBox(rows.findIndex((r) => r.lineUserId === p.lineUserId))}
                </label>
              ))}
              {absentIds.length > 0 && (
                <p className="text-xs text-[#231714]/85">
                  {absentIds.length === 1 ? "欠席でない人の勝ちで確定します" : "2人とも欠席で確定します"}
                </p>
              )}
            </div>
          </div>
        )}
        {!winner && <div className="space-y-3">
          {rows.map((r, i) => (
            <div
              key={r.lineUserId}
              className="flex items-center gap-2"
            >
              <span className="flex-1 text-sm font-medium text-[#231714] truncate">
                {r.displayName}
              </span>
              {absentBox(i)}
              {scored ? (
                <>
                  <input
                    type="number"
                    step={1}
                    min={0}
                    max={1000000}
                    aria-label={`${r.displayName}の${rules.scoreLabel}`}
                    disabled={r.absent}
                    value={r.absent ? "" : r.points}
                    onChange={(e) => setRow(i, { points: e.target.value })}
                    placeholder={rules.scoreLabel}
                    className="w-28 px-3 py-2 text-sm border border-[#231714]/10 rounded-lg text-right"
                  />
                  {needTiebreak && (
                    <input
                      type="number"
                      step={1}
                      min={0}
                      max={1000000}
                      aria-label={`${r.displayName}の${rules.tiebreakLabel}`}
                      disabled={r.absent}
                      value={r.absent ? "" : r.tiebreak}
                      onChange={(e) => setRow(i, { tiebreak: e.target.value })}
                      placeholder={rules.tiebreakLabel}
                      className="w-28 px-3 py-2 text-sm border border-[#231714]/10 rounded-lg text-right"
                    />
                  )}
                </>
              ) : (
                <>
                  <select
                    disabled={r.absent}
                    value={r.absent ? "" : r.rank}
                    onChange={(e) => setRow(i, { rank: e.target.value })}
                    className="w-20 px-2 py-2 text-sm border border-[#231714]/10 rounded-lg bg-white"
                  >
                    <option value="">順位</option>
                    {match.players.map((_, n) => (
                      <option
                        key={n + 1}
                        value={n + 1}
                      >
                        {n + 1}位
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step={100}
                    min={-pointsMax}
                    max={pointsMax}
                    disabled={r.absent}
                    value={r.absent ? "" : r.points}
                    onChange={(e) => setRow(i, { points: e.target.value })}
                    aria-label={`${r.displayName}の${hanchan > 1 ? `持ち点の合計（半荘${hanchan}回）` : "点数"}`}
                    placeholder={hanchan > 1 ? "持ち点の合計" : "点数"}
                    className="w-28 px-3 py-2 text-sm border border-[#231714]/10 rounded-lg text-right"
                  />
                </>
              )}
            </div>
          ))}
        </div>}
        {!scored && !winner && is4 && absentIds.length === 0 && (
          <div
            className={`mt-3 text-right text-xs font-medium ${total === tableTotal ? "text-[#231714]/85" : "text-red-500"}`}
          >
            合計: {total.toLocaleString()} 点
          </div>
        )}
        {scored && needTiebreak && (
          <p className="mt-3 text-xs text-[#231714]/85">
            2回目以降の{rules.tiebreakLabel}は利用者の申告で決めてください
          </p>
        )}
        {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
        <div className="mt-5 flex gap-2">
          <button
            onClick={onClose}
            className={
              "flex-1 py-2.5 text-sm font-medium text-[#231714]/80 border " +
              "border-[#231714]/10 rounded-xl hover:bg-gray-50"
            }
          >
            キャンセル
          </button>
          <button
            onClick={save}
            disabled={saving || (winner && !winnerId && absentIds.length === 0)}
            className={
              "flex-1 py-2.5 text-sm font-bold text-[#231714] bg-[#B0E401] " +
              "rounded-xl hover:opacity-90 disabled:opacity-50"
            }
          >
            {saving ? "保存中..." : "確定"}
          </button>
        </div>
      </div>
    </div>
  );
}

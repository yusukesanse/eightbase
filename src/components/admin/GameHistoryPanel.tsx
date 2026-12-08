"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import type { HistoryGame, HistoryRecord } from "@/lib/adminGameHistory";

/**
 * 履歴タブの下半分（ダーツ・ビリヤード・ポーカー）。終了した開催日を選ぶと、その日の対戦の記録と
 * 人ごとの合計が出る。「直す」で1試合ぶんの点数を直す（/api/admin/games/history）。
 * 計算はすべてサーバー（src/lib/adminGameHistory.ts）。ここは表示と入力だけ。
 */

interface DayDetail {
  eventDate: string;
  records: HistoryRecord[];
  totals: { lineUserId: string; displayName: string; totalScore: number; dayRank: number }[];
}

/** 種目ごとの言葉。値の列の名前と、合計の単位。 */
const WORDS: Record<HistoryGame, { value: string; total: string }> = {
  darts: { value: "スコア", total: "合計pt" },
  billiards: { value: "落とした玉", total: "合計点" },
  poker: { value: "チップ", total: "合計チップ" },
};

interface DaySummary { eventDate: string; participantCount: number }

const API = "/api/admin/games/history";
const FAILED = "読み込めませんでした。通信の状態を確かめて、もう一度お試しください。";

/** GET して JSON を返す。失敗（通信エラー・200以外）は理由の文を返す（黙って空にしない）。 */
async function read<T>(url: string): Promise<{ data: T; error?: undefined } | { error: string }> {
  try {
    const res = await fetch(url, { credentials: "same-origin" });
    const body = await res.json().catch(() => null);
    return res.ok && body ? { data: body as T } : { error: body?.error ?? FAILED };
  } catch {
    return { error: FAILED };
  }
}
const th = "px-3 py-2 text-left text-[11px] text-[#231714]/85";
const td = "px-3 py-2";
const input = "w-28 rounded-lg border border-[#231714]/20 px-2 py-1 text-sm tabular-nums";

export default function GameHistoryPanel({ gameCategory, onSaved }: { gameCategory: HistoryGame; onSaved?: () => void }) {
  const { seasonId } = useParams<{ seasonId: string }>();
  const [days, setDays] = useState<DaySummary[] | null>(null);
  const [daysError, setDaysError] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [detail, setDetail] = useState<DayDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  // 最後に押した日。応答が前後したとき、これと違う日の応答は捨てる（古い日の記録を出さない）。
  const latest = useRef<string | null>(null);
  const base = `${API}?gameCategory=${gameCategory}&seasonId=${seasonId}`;

  const loadDays = useCallback(async () => {
    setDaysError(null);
    setDays(null);
    const r = await read<{ days?: DaySummary[] }>(base);
    if (r.error !== undefined) setDaysError(r.error);
    else setDays(r.data.days ?? []);
  }, [base]);
  useEffect(() => { loadDays(); }, [loadDays]);

  const loadDetail = useCallback(
    // failMessage: 失敗したときに出す文（保存後の取り直し用）。失敗したら古い記録は消す（直す前の数字を残さない）。
    async (eventDate: string, failMessage?: string) => {
      const r = await read<{ day?: DayDetail }>(`${base}&eventDate=${eventDate}`);
      if (latest.current !== eventDate) return;
      if (r.error !== undefined || !r.data.day) {
        setDetail(null);
        setDetailError(failMessage ?? r.error ?? FAILED);
      } else setDetail(r.data.day);
    },
    [base]
  );

  const select = (eventDate: string) => {
    latest.current = eventDate;
    setDate(eventDate);
    setDetail(null);
    setDetailError(null);
    loadDetail(eventDate);
  };

  /**
   * 1試合を保存する。失敗したら理由を返す（成功は null）。
   * ⚠️ 保存先は**画面に出ている日（detail.eventDate）**。種目名や試合番号は日をまたいで同じなので、
   * 違う日を送ると別の日の点数を書き換えてしまう。保存後の取り直しも、その間に別の日を押していたら捨てる。
   */
  const save = async (edit: object): Promise<string | null> => {
    const eventDate = detail?.eventDate;
    if (!eventDate) return "保存に失敗しました";
    const res = await fetch(API, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameCategory, seasonId, eventDate, edit }),
    }).catch(() => null);
    if (!res?.ok) return (await res?.json().catch(() => null))?.error ?? "保存に失敗しました";
    await loadDetail(eventDate, "保存はできました。表示の更新に失敗しました。");
    onSaved?.();
    return null;
  };

  const words = WORDS[gameCategory];

  return (
    <div className="p-5 max-w-3xl">
      <h2 className="text-lg font-bold text-[#231714] mb-1">開催日ごとの記録</h2>
      <p className="text-sm text-[#231714]/80 mb-4">
        終了した開催日を選ぶと、その日の対戦の記録が出ます。点数の付け間違いは「直す」で1試合ずつ直せます。
      </p>

      {daysError ? (
        <LoadError message={daysError} onRetry={loadDays} />
      ) : days === null ? (
        <div className="py-6 text-sm text-[#231714]/80">読み込み中…</div>
      ) : days.length === 0 ? (
        <div className="bg-white rounded-xl border border-[#231714]/10 p-8 text-center text-sm text-[#231714]/80">
          終了した開催日はまだありません
        </div>
      ) : (
        <div className="flex flex-wrap gap-2 mb-5">
          {days.map((d) => (
            <button
              key={d.eventDate}
              type="button"
              onClick={() => select(d.eventDate)}
              aria-pressed={date === d.eventDate}
              className={`rounded-full border px-4 py-2 text-sm font-bold tabular-nums ${
                date === d.eventDate ? "bg-[#231714] text-white border-[#231714]" : "bg-white text-[#231714] border-[#231714]/20"
              }`}
            >
              {d.eventDate}
              <span className="ml-1 font-normal opacity-80">（{d.participantCount}名）</span>
            </button>
          ))}
        </div>
      )}

      {date && detailError && <LoadError message={detailError} onRetry={() => select(date)} />}
      {date && !detail && !detailError && <div className="py-6 text-sm text-[#231714]/80">読み込み中…</div>}

      {detail && (
        <div className="flex flex-col gap-5">
          <section>
            <h3 className="text-[13px] font-black text-[#231714] mb-1.5">{detail.eventDate} の合計</h3>
            <table className="w-full text-sm bg-white rounded-xl border border-[#231714]/10 overflow-hidden">
              <thead>
                <tr className="border-b border-[#231714]/10">
                  <th className={`${th} w-[60px]`}>当日順位</th>
                  <th className={th}>ユーザー</th>
                  <th className={`${th} text-right`}>{words.total}</th>
                </tr>
              </thead>
              <tbody>
                {detail.totals.map((t) => (
                  <tr key={t.lineUserId} className="border-b border-[#231714]/5 last:border-0">
                    <td className={`${td} font-black tabular-nums`}>{t.dayRank}</td>
                    <td className={`${td} font-bold text-[#1c1f21]`}>{t.displayName}</td>
                    <td className={`${td} text-right font-black tabular-nums`}>{t.totalScore}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {detail.records.length === 0 && <p className="text-sm text-[#231714]/80">この日の対戦の記録はありません。</p>}
          {detail.records.map((r) => (
            // 日付か記録が変わったら入力欄を作り直す（古い下書きを残さない）。
            <RecordCard key={`${detail.eventDate}-${r.id}-${JSON.stringify(r.rows)}`} game={gameCategory} record={r} onSave={save} />
          ))}
        </div>
      )}
    </div>
  );
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 bg-white rounded-xl border border-[#c0563c]/40 p-4">
      <p role="alert" className="text-sm font-bold text-[#c0563c]">{message}</p>
      <button type="button" onClick={onRetry} className="rounded-lg border border-[#231714]/20 px-3 py-1 text-sm font-bold text-[#231714]">
        再読み込み
      </button>
    </div>
  );
}

function RecordCard({ game, record, onSave }: { game: HistoryGame; record: HistoryRecord; onSave: (edit: object) => Promise<string | null> }) {
  const words = WORDS[game];
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initial = () => Object.fromEntries(record.rows.map((r) => [r.key, r.value === null ? "" : String(r.value)]));
  const [draft, setDraft] = useState<Record<string, string>>(initial);
  const [winner, setWinner] = useState(record.rows[0]?.key ?? "");

  const open = () => {
    setDraft(initial());
    setWinner(record.rows[0]?.key ?? "");
    setError(null);
    setEditing(true);
  };

  /** 入力から送る中身を作る。直すところが無ければ null、入力が不正なら文言。 */
  const buildEdit = (): object | string | null => {
    const parse = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : NaN);
    if (game === "billiards") {
      const loser = record.rows[1];
      const loserBalls = parse(draft[loser.key]);
      if (Number.isNaN(loserBalls)) return "敗者の落とした玉数は0以上の整数で入れてください";
      if (winner === record.rows[0].key && loserBalls === loser.value) return null;
      return { matchId: record.id, winnerId: winner, loserBalls };
    }
    const values: Record<string, number | null> = {};
    for (const r of record.rows) {
      const text = draft[r.key].trim();
      // ダーツは空欄＝棄権。ポーカーに棄権は無い。
      const value = text === "" && game === "darts" ? null : parse(text);
      if (value !== null && Number.isNaN(value)) return `${r.name}の${words.value}は0以上の整数で入れてください`;
      if (value !== r.value) values[r.key] = value;
    }
    if (Object.keys(values).length === 0) return null;
    return game === "darts" ? { kind: record.id, values } : { gameIndex: record.id, values };
  };

  const submit = async () => {
    const edit = buildEdit();
    if (typeof edit === "string") return setError(edit);
    if (edit === null) return setEditing(false);
    if (!window.confirm("この日の全員の順位と通算ランキングが計算し直されます。保存しますか？")) return;
    setSaving(true);
    const failed = await onSave(edit);
    setError(failed);
    setSaving(false);
    if (!failed) setEditing(false);
  };

  return (
    <section className="bg-white rounded-xl border border-[#231714]/10 overflow-hidden">
      <div className="flex items-center gap-3 px-3 py-2 border-b border-[#231714]/10">
        <h3 className="text-[13px] font-black text-[#231714]">{record.label}</h3>
        {record.note && <span className="text-[12px] text-[#231714]/80">{record.note}</span>}
        {!editing && (
          <button type="button" onClick={open} className="ml-auto rounded-lg border border-[#231714]/20 px-3 py-1 text-sm font-bold text-[#231714]">
            直す
          </button>
        )}
      </div>

      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[#231714]/10">
            <th className={th}>{game === "darts" && record.id === "cricket" ? "チーム" : "ユーザー"}</th>
            <th className={`${th} text-right`}>{words.value}</th>
            <th className={`${th} text-right`}>{game === "billiards" ? "勝敗" : "順位"}</th>
            {game !== "poker" && <th className={`${th} text-right`}>{game === "darts" ? "pt" : "点"}</th>}
          </tr>
        </thead>
        <tbody>
          {record.rows.map((r, i) => (
            <tr key={r.key} className="border-b border-[#231714]/5 last:border-0">
              <td className={`${td} font-bold text-[#1c1f21]`}>{r.name}</td>
              <td className={`${td} text-right tabular-nums`}>
                {editing && game !== "billiards" ? (
                  <input
                    className={input}
                    inputMode="numeric"
                    aria-label={`${r.name}の${words.value}`}
                    placeholder={game === "darts" ? "空欄＝棄権" : ""}
                    value={draft[r.key]}
                    onChange={(e) => setDraft({ ...draft, [r.key]: e.target.value })}
                  />
                ) : r.value === null ? (
                  game === "darts" ? "棄権" : "—"
                ) : (
                  r.value
                )}
              </td>
              <td className={`${td} text-right tabular-nums text-[#231714]/80`}>
                {game === "billiards" ? (i === 0 ? "勝ち" : "負け") : r.rank ?? "—"}
              </td>
              {game !== "poker" && <td className={`${td} text-right font-black tabular-nums`}>{r.points}</td>}
            </tr>
          ))}
        </tbody>
      </table>

      {editing && (
        <div className="flex flex-wrap items-center gap-3 px-3 py-3 border-t border-[#231714]/10 bg-[#231714]/[0.03]">
          {game === "billiards" && (
            <>
              <label className="text-sm text-[#231714]">
                勝者
                <select className={`${input} ml-2 w-40`} value={winner} onChange={(e) => setWinner(e.target.value)}>
                  {record.rows.map((r) => (
                    <option key={r.key} value={r.key}>{r.name}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm text-[#231714]">
                敗者の落とした玉数
                <input
                  className={`${input} ml-2 w-20`}
                  inputMode="numeric"
                  value={draft[record.rows[1].key]}
                  onChange={(e) => setDraft({ ...draft, [record.rows[1].key]: e.target.value })}
                />
              </label>
            </>
          )}
          <button type="button" onClick={submit} disabled={saving} className="rounded-lg bg-[#231714] px-4 py-1.5 text-sm font-bold text-white disabled:opacity-50">
            {saving ? "保存中…" : "保存"}
          </button>
          <button type="button" onClick={() => setEditing(false)} disabled={saving} className="rounded-lg border border-[#231714]/20 px-4 py-1.5 text-sm text-[#231714]">
            やめる
          </button>
          {error && <p role="alert" className="w-full text-sm font-bold text-[#c0563c]">{error}</p>}
        </div>
      )}
    </section>
  );
}

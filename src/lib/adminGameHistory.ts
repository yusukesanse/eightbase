/**
 * 管理画面「履歴」タブ（ダーツ・ビリヤード・ポーカー）。
 * 終了した開催日の対戦の記録を見て、管理者が1試合ごとに点数を直す。
 *
 * 直すのは2か所: ①当日の記録 `{game}DayState`（元データ）②その日の全員ぶんの `scores`（通算・当日成績の素）。
 * scores は当日と同じ純関数（compute*DayScores）で**全員ぶん計算し直す**（1人だけ書き換えない。
 * ダーツの pt とどの種目の当日順位も、他の人の値で変わるため）。
 * 種目の差は「修正の当て方と検証（apply*Edit）」と「計算関数の呼び分け」だけ。3種目でコピーしない。
 * 直せるのは値だけ。試合の追加・削除、人やチームの増減はしない。終了していない日は直せない（当日の画面で直す）。
 */

import { getDb } from "@/lib/firebaseAdmin";
import { writeAuditLog } from "@/lib/auditLog";
import { todayJst } from "@/lib/date";
import { isValidDartsReportValue } from "@/lib/dartsEntryValidation";
import { computeDartsDayScores, computeDartsEventResults } from "@/lib/dartsDay";
import { computeBilliardsDayScores } from "@/lib/billiardsDay";
import { computePokerDayScores } from "@/lib/pokerDay";
import { rankByChips } from "@/lib/pokerScore";
import { DARTS_EVENT_LABEL, type DartsDayState } from "@/types/darts";
import { BILLIARDS_MAX_LOSER_BALLS, BILLIARDS_WINNER_POINTS, type BilliardsDayState } from "@/types/billiards";
import { POKER_INITIAL_CHIPS, type PokerDayState } from "@/types/poker";

export const HISTORY_GAMES = ["darts", "billiards", "poker"] as const;
export type HistoryGame = (typeof HISTORY_GAMES)[number];
export const isHistoryGame = (v: unknown): v is HistoryGame => HISTORY_GAMES.includes(v as HistoryGame);

// ─── 修正を当てる（純関数） ──────────────────────────────────────────────────

export type ApplyResult<D> =
  | {
      ok: true;
      changed: boolean;
      day: D; // 直した後（引数の day は書き換えない）
      record: string | number; // どの試合か（ダーツ=種目 / ビリヤード=matchId / ポーカー=gameIndex）
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    }
  | { ok: false; error: string };

const fail = (error: string) => ({ ok: false as const, error });

/** 配列でない素のオブジェクトだけ通す（リクエスト由来）。 */
function asObject(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/**
 * values（キー → 新しい値）を reports に当てる。ダーツとポーカーで共用。
 * ⚠️ キーの有無は Object.hasOwn で見る（`reports["constructor"]` は素のオブジェクトで undefined にならない）。
 */
function applyValues<R extends { reportedAt: string }>(
  reports: Record<string, R>,
  values: unknown,
  field: keyof R,
  isValid: (v: unknown) => boolean,
  invalidMessage: string
): { before: Record<string, unknown>; after: Record<string, unknown> } | { error: string } {
  const entries = Object.entries(asObject(values) ?? {});
  if (entries.length === 0) return { error: "直す値がありません" };
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    if (!Object.hasOwn(reports, key)) return { error: "この試合に記録のない人（チーム）は直せません" };
    if (!isValid(value)) return { error: invalidMessage };
    before[key] = reports[key][field];
    after[key] = value;
    reports[key] = { ...reports[key], [field]: value };
  }
  return { before, after };
}

const changedValues = (before: Record<string, unknown>, after: Record<string, unknown>) =>
  Object.keys(after).some((k) => before[k] !== after[k]);

/** ダーツ: `{ kind, values: { 人またはチームのキー: 数値 | null（棄権） } }`。 */
export function applyDartsEdit(src: DartsDayState, edit: unknown): ApplyResult<DartsDayState> {
  const kind = asObject(edit)?.kind;
  const day = structuredClone(src);
  const ev = day.events.find((e) => e.kind === kind);
  if (!ev) return fail("種目が不正です");
  if (ev.status !== "confirmed") return fail("確定していない種目は直せません");
  const r = applyValues(ev.reports, asObject(edit)?.values, "value", isValidDartsReportValue, "値は0〜1,000,000の整数か、棄権で入力してください");
  if ("error" in r) return fail(r.error);
  return { ok: true, changed: changedValues(r.before, r.after), day, record: ev.kind, ...r };
}

/** ビリヤード: `{ matchId, winnerId, loserBalls }`。勝者は対戦した2人のどちらか（敗者はもう一方）。 */
export function applyBilliardsEdit(src: BilliardsDayState, edit: unknown): ApplyResult<BilliardsDayState> {
  const e = asObject(edit);
  const day = structuredClone(src);
  // matchId が文字列でなければ先に拒否（matchId の無い旧データの試合に undefined 同士で当たらないように）。
  const m = typeof e?.matchId === "string" ? (day.matches ?? []).find((x) => x.matchId === e.matchId) : undefined;
  if (!e || !m) return fail("対象の試合が見つかりません");
  const { winnerId, loserBalls } = e;
  if (winnerId !== m.winnerId && winnerId !== m.loserId) return fail("勝者は対戦した2人から選んでください");
  if (typeof loserBalls !== "number" || !Number.isInteger(loserBalls) || loserBalls < 0 || loserBalls > BILLIARDS_MAX_LOSER_BALLS) {
    return fail(`敗者の玉数は0〜${BILLIARDS_MAX_LOSER_BALLS}で入力してください`);
  }
  const before = { winnerId: m.winnerId, loserId: m.loserId, loserBalls: m.loserBalls };
  const after = { winnerId, loserId: winnerId === m.winnerId ? m.loserId : m.winnerId, loserBalls };
  Object.assign(m, after);
  return { ok: true, changed: changedValues(before, after), day, record: m.matchId, before, after };
}

/**
 * ポーカー: `{ gameIndex, values: { lineUserId: チップ } }`。
 * 上限は当日と同じ「場の総チップ」＝初期チップ × その試合でチップを入れた人数
 * （2026-11-26 より前の試合はディーラー抜きなので、reports の人数で数える）。
 */
export function applyPokerEdit(src: PokerDayState, edit: unknown): ApplyResult<PokerDayState> {
  const gameIndex = asObject(edit)?.gameIndex;
  const day = structuredClone(src);
  const game = day.games.find((g) => g.gameIndex === gameIndex);
  if (!game) return fail("対象の試合が見つかりません");
  if (game.status !== "confirmed") return fail("確定していない試合は直せません");
  const max = POKER_INITIAL_CHIPS * Object.keys(game.reports).length;
  const r = applyValues(
    game.reports,
    asObject(edit)?.values,
    "chips",
    (v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max,
    `チップは0〜${max}の整数で入力してください`
  );
  if ("error" in r) return fail(r.error);
  return { ok: true, changed: changedValues(r.before, r.after), day, record: game.gameIndex, ...r };
}

// ─── 表示用の整形 ────────────────────────────────────────────────────────────

/** 1試合（ダーツは1種目）の記録。rows のキーが修正のキーになる。 */
export interface HistoryRecord {
  id: string | number;
  label: string;
  note?: string;
  /** ビリヤードは [勝者, 敗者] の順（敗者の value が落とした玉数）。 */
  rows: { key: string; name: string; value: number | null; rank: number | null; points: number | null }[];
}

interface Member { lineUserId: string; displayName: string; pictureUrl?: string }
type NameOf = (id: string) => string;
const nameOf = (day: { participants: Member[] }): NameOf => {
  const byId = new Map(day.participants.map((p) => [p.lineUserId, p.displayName]));
  return (id: string) => byId.get(id) || "ユーザー";
};

function dartsRecords(day: DartsDayState, name: NameOf): HistoryRecord[] {
  return day.events.map((ev) => {
    const results = computeDartsEventResults(day, ev);
    const rows =
      ev.kind === "cricket"
        ? (day.cricketTeams ?? []).map((t) => {
            const r = results.find((x) => x.teamId === t.teamId);
            return { key: t.teamId, name: t.memberIds.map(name).join("・"), value: r?.value ?? null, rank: r?.rank ?? null, points: r?.points ?? 0 };
          })
        : results.map((r) => ({ key: r.lineUserId, name: name(r.lineUserId), value: r.value, rank: r.rank, points: r.points }));
    return { id: ev.kind, label: DARTS_EVENT_LABEL[ev.kind], rows };
  });
}

function billiardsRecords(day: BilliardsDayState, name: NameOf): HistoryRecord[] {
  return (day.matches ?? []).map((m, i) => ({
    id: m.matchId,
    label: `第${i + 1}試合`,
    rows: [
      { key: m.winnerId, name: name(m.winnerId), value: null, rank: 1, points: BILLIARDS_WINNER_POINTS },
      { key: m.loserId, name: name(m.loserId), value: m.loserBalls, rank: 2, points: m.loserBalls },
    ],
  }));
}

function pokerRecords(day: PokerDayState, name: NameOf): HistoryRecord[] {
  return day.games
    .filter((g) => g.status === "confirmed")
    .map((g) => {
      const players = Object.entries(g.reports).map(([id, r]) => ({ id, chips: r.chips, name: name(id) }));
      const rank = new Map(rankByChips(players).map((r) => [r.id, r.rank]));
      return {
        id: g.gameIndex,
        label: `第${g.gameIndex}試合`,
        note: `ディーラー: ${name(g.dealerId)}`,
        rows: players
          .map((p) => ({ key: p.id, name: p.name, value: p.chips, rank: rank.get(p.id) ?? null, points: null }))
          .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0)),
      };
    });
}

// ─── 種目の呼び分け（差はここだけ） ──────────────────────────────────────────

interface BaseDay { eventDate: string; participants: Member[]; finishedAt?: string | null }

/**
 * 終了した開催日か。一覧・詳細・修正のすべてがこの1つで判定する（別々に書くと「一覧に出るのに直せない」になる）。
 * ポーカーだけ、終了の印（finishedAt）が無くても「過ぎた日で、確定済みの試合が1つ以上ある」なら終了とみなす
 * （2026-11-26 より前のポーカーには finishedAt を書く経路が無かった）。本番は TZ=UTC なので「今日」は JST で比べる。
 */
export function isFinishedDay(game: HistoryGame, day: BaseDay, today: string = todayJst()): boolean {
  if (day.finishedAt) return true;
  return (
    game === "poker" &&
    day.eventDate < today &&
    ((day as unknown as PokerDayState).games ?? []).some((g) => g.status === "confirmed")
  );
}

/**
 * 計算と表示に使う名簿を「その日の scores が保存されている人」に揃えたコピーを返す（day 自体は書き換えない）。
 * 終了後に名簿の paid が変わる（後から入金確認された等）と、当日の純関数はその人も母数に入れてしまい、
 * 本日終了のときと違う順位・pt になったり、新しい scores が作られたりする。終了時と同じ母数に戻すため。
 */
function withFinishRoster<D extends BaseDay>(day: D, scoredIds: Set<string>): D {
  return { ...day, participants: day.participants.filter((p) => scoredIds.has(p.lineUserId)) };
}
const scoredIdsOf = (docs: { data: () => FirebaseFirestore.DocumentData }[]) =>
  new Set(docs.map((d) => d.data().lineUserId as string));
interface GameDef<D> {
  apply: (day: D, edit: unknown) => ApplyResult<D>;
  /** 当日の「本日終了」と同じ純関数。再実装しない。 */
  scores: (day: D) => { lineUserId: string; totalScore: number; details: object }[];
  /** day は順位・pt の計算に使う名簿。名前は name から引く（名簿を絞っても名前は出せるように別に渡す）。 */
  records: (day: D, name: NameOf) => HistoryRecord[];
}
const GAMES = {
  darts: { apply: applyDartsEdit, scores: computeDartsDayScores, records: dartsRecords } satisfies GameDef<DartsDayState>,
  billiards: { apply: applyBilliardsEdit, scores: computeBilliardsDayScores, records: billiardsRecords } satisfies GameDef<BilliardsDayState>,
  poker: { apply: applyPokerEdit, scores: computePokerDayScores, records: pokerRecords } satisfies GameDef<PokerDayState>,
};
const defOf = (game: HistoryGame) => GAMES[game] as unknown as GameDef<BaseDay>;
const dayRefOf = (game: HistoryGame, seasonId: string, eventDate: string) =>
  getDb().collection(`${game}DayState`).doc(`${seasonId}_${eventDate}`);
/** scores.gameId。各 finish*Day / confirmPokerGame と同じ形。 */
const gameIdOf = (game: HistoryGame, seasonId: string, eventDate: string) => `${game}-${seasonId}-${eventDate}`;

// ─── 読む ────────────────────────────────────────────────────────────────────

/** 終了した開催日の一覧（新しい順）。読み取りは dayState の seasonId 等値1クエリだけ。 */
export async function listFinishedDays(game: HistoryGame, seasonId: string) {
  const snap = await getDb().collection(`${game}DayState`).where("seasonId", "==", seasonId).get();
  return snap.docs
    .map((d) => d.data() as BaseDay)
    .filter((d) => isFinishedDay(game, d))
    .map((d) => ({ eventDate: d.eventDate, participantCount: (d.participants ?? []).length }))
    .sort((a, b) => b.eventDate.localeCompare(a.eventDate));
}

/** その日の対戦の記録と人ごとの合計。読み取りは dayState 1件＋scores の gameId 等値1クエリ。終了前・無い日は null。 */
export async function getHistoryDay(game: HistoryGame, seasonId: string, eventDate: string) {
  const [daySnap, scoreSnap] = await Promise.all([
    dayRefOf(game, seasonId, eventDate).get(),
    getDb().collection("scores").where("gameId", "==", gameIdOf(game, seasonId, eventDate)).get(),
  ]);
  const day = daySnap.data() as BaseDay | undefined;
  if (!day || !isFinishedDay(game, day)) return null;
  const name = nameOf(day);
  const totals = scoreSnap.docs
    .map((d) => d.data())
    .map((s) => ({
      lineUserId: s.lineUserId as string,
      displayName: (s.displayName as string) || name(s.lineUserId),
      totalScore: Number(s.totalScore) || 0,
      dayRank: Number(s.details?.dayRank) || 0,
    }))
    .sort((a, b) => a.dayRank - b.dayRank || a.displayName.localeCompare(b.displayName, "ja"));
  // 順位・pt は絞った名簿で計算し、名前は絞る前の名簿から引く（昔のポーカーでずっとディーラーだった人には scores が無い）。
  const records = defOf(game).records(withFinishRoster(day, scoredIdsOf(scoreSnap.docs)), name);
  return { eventDate, finishedAt: day.finishedAt ?? null, records, totals };
}

// ─── 直す ────────────────────────────────────────────────────────────────────

export type EditHistoryResult = { ok: true; changed: boolean } | { ok: false; status: number; error: string };

export async function editHistoryDay(a: {
  game: HistoryGame;
  seasonId: string;
  eventDate: string;
  edit: unknown;
  admin: string; // 管理者のメール
}): Promise<EditHistoryResult> {
  const { game, seasonId, eventDate, admin } = a;
  const db = getDb();
  const def = defOf(game);
  const gameId = gameIdOf(game, seasonId, eventDate);
  const dayRef = dayRefOf(game, seasonId, eventDate);

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(dayRef);
    if (!snap.exists) return { ok: false as const, status: 404, error: "この開催日の記録がありません" };
    const day = snap.data() as BaseDay;
    if (!isFinishedDay(game, day)) {
      return { ok: false as const, status: 409, error: "まだ終了していない開催日です。当日の画面で直してください" };
    }
    const applied = def.apply(day, a.edit);
    if (!applied.ok) return { ok: false as const, status: 400, error: applied.error };
    if (!applied.changed) return { ok: true as const, changed: false as const };

    // 読み取りはここまでで済ませる（この後は書き込みだけ）。直す前の合計は保存済みの値を監査に残す。
    const stored = await tx.get(db.collection("scores").where("gameId", "==", gameId));
    if (stored.empty) {
      return { ok: false as const, status: 409, error: "この開催日の成績が保存されていないため、直せません" };
    }
    const storedById = new Map(stored.docs.map((d) => [d.id, d.data()]));

    const now = new Date().toISOString();
    tx.set(dayRef, { ...applied.day, updatedAt: now });

    // scores のフィールドは各 finish*Day / confirmPokerGame と同じ。createdAt は書かない（merge で元の値を保つ）。
    const memberById = new Map(day.participants.map((p) => [p.lineUserId, p]));
    const totals: Record<string, { before: number | null; after: number }> = {};
    for (const s of def.scores(withFinishRoster(applied.day, scoredIdsOf(stored.docs)))) {
      const docId = `${gameId}-${s.lineUserId}`;
      const prev = storedById.get(docId);
      const m = memberById.get(s.lineUserId);
      tx.set(
        db.collection("scores").doc(docId),
        {
          gameId,
          gameCategory: game,
          lineUserId: s.lineUserId,
          displayName: m?.displayName ?? "",
          pictureUrl: m?.pictureUrl ?? "",
          seasonId,
          yearMonth: eventDate.slice(0, 7),
          totalScore: s.totalScore,
          details: s.details,
          playedAt: eventDate,
          recordedBy: `admin:${admin}`,
          updatedAt: now,
          ...(prev ? {} : { createdAt: now }),
        },
        { merge: true }
      );
      totals[s.lineUserId] = { before: prev ? Number(prev.totalScore) : null, after: s.totalScore };
    }
    return { ok: true as const, changed: true as const, meta: { eventDate, seasonId, record: applied.record, before: applied.before, after: applied.after, totals } };
  });

  if (!result.ok) return result;
  // 監査はコミットの後（トランザクションの関数は再実行されうる）。
  if (result.changed) {
    await writeAuditLog({ eventType: "score.adminEdited", gameCategory: game, actor: admin, target: { date: eventDate }, meta: result.meta });
  }
  return { ok: true, changed: result.changed };
}

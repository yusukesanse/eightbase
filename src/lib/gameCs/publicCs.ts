/**
 * CS（利用者向け・閲覧）の公開DTOと GET の本体。種目の違いは GameCsRules で受ける。
 * 公開DTO: 内部 lineUserId は返さず、代わりに isMe / seed を付与する。
 */
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/firebaseAdmin";
import { getActiveSeason } from "@/lib/mahjong";
import { ensureCsClosed } from "@/lib/mahjongCsServer";
import { isManualCs, waitlistPosition } from "@/lib/mahjongCsEntry";
import { ticketLabel } from "@/lib/mahjongCsBracket";
import { absenteeRedoBlocked, redoApprovers, redoRequestBlocked, waitingUpstreamRedo } from "@/lib/gameCs/absent";
import { cutsFor, evaluateCsMatch, evaluateMahjongMatch, legacyPoints, present, sameTieGroup, tieRankOptions } from "@/lib/gameCsMatch";
import { legacyWinRank } from "@/lib/gameCsWinnerMatch";
import { isLegacyDartsMatch, type DartsGames } from "@/lib/gameCs/dartsGames";
import { hanchanCountOf } from "@/lib/gameCs/mahjongHanchan";
import type { GameCsRules } from "@/lib/gameCsRules";
import type { MahjongCsEvent } from "@/types";

export type PublicCs = ReturnType<typeof toPublicCs>;

/** CSイベントを公開DTOに整形（lineUserId を除去し isMe/seed を付与）。 */
export function toPublicCs(event: MahjongCsEvent & { demoDummy?: boolean }, userId: string, rules: GameCsRules) {
  const manual = isManualCs(event);
  // 勝った人を申告する種目（ビリヤード）。他種目の応答にはキーを足さない
  const winner = rules.report === "winner";
  // 麻雀の新方式だけ: 着順は持ち点から自動（同点は着順を選ぶ・合計の不一致を見せる）
  const mahjong = rules.game === "mahjong" && isManualCs(event);
  const entries = event.entries ?? [];
  const mine = entries.find((e) => e.lineUserId === userId);
  const legacyEntered = event.entrants.some((e) => e.lineUserId === userId);
  const myEntry = manual
    ? (mine ? { state: mine.state, waitlistPosition: waitlistPosition(entries, userId) } : null)
    : (legacyEntered ? { state: "confirmed" as const, waitlistPosition: null } : null);
  // 大会内だけの連番。内部IDやそのハッシュを公開しない。
  const playerKeys = new Map<string, string>();
  for (const p of [...event.entrants, ...event.rounds.flatMap((r) => r.matches.flatMap((m) => m.players))]) {
    if (!playerKeys.has(p.lineUserId)) playerKeys.set(p.lineUserId, `player-${playerKeys.size}`);
  }
  const seedIds = new Set(event.entrants.filter((e) => e.seed).map((e) => e.lineUserId));
  const player = (
    p: { lineUserId: string; displayName: string; pictureUrl?: string; points?: number | null; rank?: number | null; absent?: boolean; dartsGames?: DartsGames; hanchanPoints?: number[] },
    claims?: Record<string, string>,
    tiebreakPending = false,
    tie: { tied?: boolean; values?: number[]; round?: number } = {},
  ) => {
    // 旧形式のビリヤードは結果が won にある（rank はリーグのシード順位）。表示だけ着順に直す
    const legacyRank = winner && !manual ? legacyWinRank(p) : undefined;
    return {
      playerKey: playerKeys.get(p.lineUserId)!,
      displayName: p.displayName,
      pictureUrl: p.pictureUrl ?? "",
      // 旧形式はポーカーが chips、ダーツが score に値を持つ（管理画面と同じ補い方）
      points: p.points ?? legacyPoints(p) ?? null,
      rank: legacyRank !== undefined ? legacyRank : p.rank ?? null,
      seed: seedIds.has(p.lineUserId),
      isMe: p.lineUserId === userId,
      // 欠席かどうかだけ返す（誰が押したかは返さない）
      ...(p.absent ? { absent: true } : {}),
      // 追加勝負（麻雀は着順選び）の今の回をまだ出していない（同卓の人が欠席にできる相手）。真偽値だけ
      ...(tiebreakPending ? { tiebreakPending: true } : {}),
      // 追加勝負（麻雀は着順決め）の対象。卓の全員に見せる（誰と誰が同点か）
      ...(tie.tied ? { tied: true } : {}),
      // 確定した卓の追加勝負の値（回の順）。持ち点と同じく確定後は全員に見せる（同点からどう決まったか）
      ...(tie.values?.length ? { tiebreakValues: tie.values } : {}),
      // ダーツの3ゲームの値（卓の全員に見せる。自動で出た順位の根拠）と、同点の人の今の回（「選ぶ」に付けて送る）
      ...(p.dartsGames ? { games: p.dartsGames } : {}),
      // 麻雀の半荘が複数の卓だけ: 半荘ごとの持ち点（卓の全員に見せる。合計と連対数の根拠）。持つのは麻雀の選手だけ
      ...(p.hanchanPoints ? { hanchanPoints: p.hanchanPoints } : {}),
      ...(tie.round ? { tieRound: tie.round } : {}),
      // 勝者申告: 申告済みかだけ返す（誰を勝者にしたかは返さない）
      ...(winner && manual ? { claimed: claims?.[p.lineUserId] != null } : {}),
    };
  };
  const nameOf = (id: string | null) => {
    const e = id ? event.entrants.find((x) => x.lineUserId === id) : null;
    return e ? { displayName: e.displayName, pictureUrl: e.pictureUrl ?? "" } : null;
  };
  // 旧形式のビリヤードは表彰を championId・runnerUpId・thirdId に持つ
  const legacy = event as { runnerUpId?: string | null; thirdId?: string | null };
  const podium = event.podium ?? (winner && !manual && event.championId
    ? { gold: event.championId, silver: legacy.runnerUpId ?? null, bronze: legacy.thirdId ?? null } : null);
  // 旧形式のビリヤードは3位決定戦を決勝ラウンドの2卓目に入れている。そのままだと画面が「勝者が優勝」と出すので、
  // 表示だけ決勝の前の独立ラウンド（third）に分ける（新形式と同じ並び）。
  const rounds = winner && !manual
    ? event.rounds.flatMap((r) => {
      const third = r.type === "final" ? r.matches.filter((m) => m.label === "3位決定戦") : [];
      return third.length === 0 ? [r] : [
        { ...r, type: "third" as const, label: "3位決定戦", matches: third },
        { ...r, matches: r.matches.filter((m) => m.label !== "3位決定戦") },
      ];
    })
    : event.rounds;
  // 敗者が3位決定戦へ進む卓（place:2 の札の出どころ）。ビリヤードだけ
  const loserSources = new Set(winner && manual ? event.rounds.flatMap((r) => r.matches.flatMap((m) => (m.seats ?? [])
    .flatMap((seat) => (seat?.kind === "ticket" && seat.place === 2 ? [seat.fromMatchId] : [])))) : []);
  const champEntrant = event.championId ? event.entrants.find((e) => e.lineUserId === event.championId) : null;
  return {
    csEventId: event.csEventId,
    seasonId: event.seasonId,
    name: event.name,
    eventDate: event.eventDate,
    status: event.status,
    capacity: manual ? event.capacity! : null,
    entryOpensAt: manual ? event.entryOpensAt ?? null : null,
    entryClosesAt: manual ? event.entryClosesAt ?? null : null,
    confirmedCount: manual ? entries.filter((e) => e.state === "confirmed").length : event.entrants.length,
    waitlistCount: manual ? entries.filter((e) => e.state === "waitlisted").length : 0,
    myEntry,
    demoDummy: event.demoDummy ?? false,
    champion: champEntrant ? { displayName: champEntrant.displayName, pictureUrl: champEntrant.pictureUrl ?? "" } : null,
    // 麻雀は podium を書かないので常に null
    podium: podium ? {
      gold: nameOf(podium.gold), silver: nameOf(podium.silver), bronze: nameOf(podium.bronze),
    } : null,
    entrants: event.entrants.map((e) => ({ playerKey: playerKeys.get(e.lineUserId)!, displayName: e.displayName, pictureUrl: e.pictureUrl ?? "", tier: e.tier, rank: e.rank, seed: e.seed, isMe: e.lineUserId === userId })),
    rounds: rounds.map((r) => ({
      type: r.type,
      label: r.label,
      advanceCount: r.advanceCount,
      matches: r.matches.map((m) => {
        // 追加勝負（麻雀は同点の人の着順選び）の対象か。evaluate は純関数・読み取りなし
        // 追加勝負の値を出さずに欠席にされた本人（持ち点あり）は、値を出せば欠席が外れる。出席扱いで判定して対象・回番号を返す
        const meIn = m.players.find((p) => p.lineUserId === userId);
        const tbPlayers = meIn?.absent && meIn.points != null ? m.players.map((p) => (p === meIn ? present(p) : p)) : m.players;
        const tb = m.status === "tiebreak"
          ? evaluateCsMatch(rules.game, tbPlayers, cutsFor(r.type === "final", m.advanceCount ?? r.advanceCount, m.advanceCuts)) : null;
        const sameGroup = tb ? sameTieGroup(tb) : null;
        // 確定済みの卓の「来ていた」申請。見えるのは申請した本人と、承認できる人（欠席でなかった同卓者）だけ
        // 承認できる人は、申請の値を入れた結果で外れる人（いなければ欠席でなかった同卓者）。申告ルートと同じ判定（redoApprovers）
        const pending = manual && m.status === "completed" && m.redoRequest && meIn
          && !absenteeRedoBlocked(event, event.rounds, m.matchId) ? m.redoRequest : null;
        const approvers = pending ? redoApprovers({ rules, isFinal: r.type === "final", advance: m.advanceCount ?? r.advanceCount, splits: m.advanceCuts }, m, pending) : null;
        const request = pending && (pending.lineUserId === userId || (approvers && "ids" in approvers && approvers.ids.includes(userId))) ? pending : null;
        const nameIn = (id: string | undefined) => m.players.find((p) => p.lineUserId === id)?.displayName ?? "";
        // ダーツの3ゲームの卓: 同点は値を出さず、卓の誰かが上になる人を選ぶ（自分の番・相手の未提出という考えが無い）
        const threeGames = rules.game === "darts" && manual && !isLegacyDartsMatch(m.players);
        const level = threeGames ? undefined : tb?.tiebreakLevel[userId];
        const tiebreakMine = !!level;
        const myTiebreakValue = level ? m.players.find((p) => p.lineUserId === userId)?.tiebreakPoints?.[level - 1] : undefined;
        // 麻雀（新方式）: 全員そろったのに合計が100,000点でない卓は、その合計を卓の全員に見せる
        const mismatch = mahjong && m.status === "reporting" ? evaluateMahjongMatch(m.players) : undefined;
        const total = mismatch?.total;
        return {
          matchId: m.matchId, label: m.label, status: m.status, players: m.players.map((p) => player(p, m.claims,
            // 自分と同じ同点の組で、今の回をまだ出していない人（自分が欠席にできる相手）
            !!tb && !threeGames && !!meIn && !p.absent && sameGroup!(meIn, p)
            // 承認でやり直した卓は、承認した人に、戻った人のぶんだけ（markAbsent と同じ条件。押しても 409 になる印を出さない）
            && (!m.redoApproved || (m.redoApproved.by.includes(userId) && p.lineUserId === m.redoApproved.lineUserId))
            && p.tiebreakPoints?.[tb.tiebreakLevel[p.lineUserId] - 1] == null,
            { tied: !!tb?.tiebreakLevel[p.lineUserId], round: threeGames ? tb?.tiebreakLevel[p.lineUserId] : undefined,
              // 3ゲームの卓の同点の決着（1・0）は点数ではないので出さない
              values: m.status === "completed" && rules.game !== "mahjong" && !winner && !threeGames ? p.tiebreakPoints?.filter((v) => v != null) : undefined })),
          ...(typeof m.advanceCount === "number" ? { advanceCount: m.advanceCount } : {}),
          // 行き先が複数ある卓だけ: 着順ごとの行き先（卓名）。札は確定後も fromMatchId と place を持つので、確定後も引ける
          ...(m.advanceCuts?.length ? { advanceTo: event.rounds.flatMap((x) => x.matches).flatMap((target) => {
            const places = (target.seats ?? []).flatMap((seat) => (seat?.kind === "ticket" && seat.fromMatchId === m.matchId ? [seat.place] : []));
            return places.length > 0 ? [{ from: Math.min(...places), to: Math.max(...places), label: target.label }] : [];
          }).sort((a, b) => a.from - b.from) } : {}),
          // どの卓で何回目か（麻雀だけ。これが入る前に確定したCSは null）。他種目の応答にはキーを足さない
          ...(rules.physicalTables ? { place: m.place ?? null } : {}),
          pendingSeats: (m.seats ?? []).flatMap((seat) =>
            seat?.kind === "ticket" && typeof seat.fromMatchId === "string" && !seat.lineUserId
              ? [ticketLabel(event.rounds, seat.fromMatchId, seat.place, winner)] : []),
          tiebreakMine,
          ...(threeGames ? { threeGames: true } : {}),
          // 勝者申告: 自分の申告を me / opponent で返す（相手の lineUserId は出さない）。卓にいない人・未申告は null
          ...(winner && manual ? {
            loserAdvances: loserSources.has(m.matchId),
            myClaim: m.claims?.[userId] == null ? null : m.claims[userId] === userId ? "me" as const : "opponent" as const,
          } : {}),
          // 対象者だけ: 今の回の追加勝負の値を送ったか（送った後も相手がそろうまで tiebreak のまま＝画面で「相手待ち」を出す）
          ...(tiebreakMine ? {
            // 今の回（1始まり）。画面は申告にこの番号を付ける
            tiebreakRound: level!,
            tiebreakSubmitted: myTiebreakValue != null,
            // 自分が今の回に送った値（「申告を修正」でシートに入れる）
            ...(myTiebreakValue != null ? { tiebreakValue: myTiebreakValue } : {}),
            // 麻雀: 選べる着順（同点の人たちの位置）
            ...(mahjong ? { tieRankOptions: tieRankOptions(tb!, userId) } : {}),
          } : {}),
          ...(total !== undefined ? { totalMismatch: total } : {}),
          // 麻雀の半荘が複数の卓だけ: 回数と、合計が合わない半荘（1始まり）。他種目・1回の卓の応答にはキーを足さない
          ...(mahjong && hanchanCountOf(m) > 1 ? { hanchanCount: hanchanCountOf(m) } : {}),
          ...(mismatch?.hanchan !== undefined ? { totalMismatchHanchan: mismatch.hanchan } : {}),
          // 前の卓の「来ていた」申請が承認待ちで、この卓の申告を止めている（誰の申請かは出さない。真偽値だけ）
          ...(manual && m.status !== "completed" && waitingUpstreamRedo(event, event.rounds, m) ? { waitingUpstreamRedo: true } : {}),
          // 欠席で確定した卓に、欠席にされた本人が「来ていた」と申請できるか（管理者が欠席にした人・申請がすでにある卓は不可）。本人にだけ返す
          ...(manual && !m.redoRequest && !redoRequestBlocked(event, event.rounds, m, userId) ? { canRedo: true } : {}),
          // 申請の中身。lineUserId は出さない（表示名と値だけ）。requestedAt は承認・却下に付けて送る（差し替えられた申請を承認させない）
          ...(request ? { redoRequest: {
            mine: request.lineUserId === userId, displayName: nameIn(request.lineUserId), requestedAt: request.requestedAt,
            // 承認する人だけ: 自分はもう承認したか（全員の承認が要る申請で、ほかの人を待っている）
            ...(request.lineUserId !== userId ? { approved: request.approvedBy?.includes(userId) ?? false } : {}),
            ...(request.points !== undefined ? { points: request.points } : {}),
            ...(request.claim !== undefined ? { winnerName: nameIn(request.claim) } : {}),
          } } : {}),
          // 麻雀: 選んだ着順が重なって選び直しになっている（2回目以降）。卓の全員に見せる
          ...(mahjong && tb ? { rankConflict: Object.values(tb.tiebreakLevel).some((l) => l >= 2) } : {}),
        };
      }),
    })),
  };
}

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

/** GET /api/{game}/cs — アクティブシーズンの最新CS（利用者向け・閲覧）。旧形式は自動で始めない。 */
export async function handleCsGet(
  req: NextRequest,
  rules: GameCsRules,
  getUserId: (req: NextRequest) => Promise<string | null>
): Promise<NextResponse> {
  try {
    // 認証とアクティブシーズン取得は独立＝並列化。
    const [userId, season] = await Promise.all([getUserId(req), getActiveSeason(rules.game)]);
    if (!userId) {
      return NextResponse.json({ error: "認証が必要です" }, { status: 401 });
    }
    if (!season) return NextResponse.json({ event: null, entered: false }, NO_STORE);

    const snap = await getDb()
      .collection(rules.collection)
      .where("seasonId", "==", season.seasonId)
      .get();

    const events = snap.docs
      .map((d) => ({ ...(d.data() as MahjongCsEvent & { demoDummy?: boolean }), csEventId: d.id }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    // 受付締切を過ぎた新方式の CS は参加者を確定してから公開整形
    const raw = events[0] ? await ensureCsClosed(events[0], rules.collection) : null;
    const event = raw ? toPublicCs(raw, userId, rules) : null;
    return NextResponse.json({ event, entered: event?.myEntry != null }, NO_STORE);
  } catch (error) {
    console.error(`[${rules.game}/cs] GET error:`, error);
    return NextResponse.json({ error: "取得に失敗しました" }, { status: 500 });
  }
}

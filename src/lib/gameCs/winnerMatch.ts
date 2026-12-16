/**
 * 勝った人を申告する種目（ビリヤード）のCS申告。卓の2人がそれぞれ勝者を送り、一致したら確定。
 * 食い違いは確認待ち（disputed）で卓が止まり、片方が出し直すか管理者が確定する（/fix）。
 * 並行申告の取りこぼしを防ぐため transaction 内で更新する。点数を申告する種目は scoreMatch.ts。
 */
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/firebaseAdmin";
import { requireGameUser } from "@/lib/auth";
import { isProduction } from "@/lib/env";
import { isManualCs } from "@/lib/mahjongCsEntry";
import { afterMatchCompleted } from "@/lib/mahjongCsBracket";
import { claimWinner, settleWinner, winnerPodium } from "@/lib/gameCsWinnerMatch";
import { absentTargetId, markAbsent } from "@/lib/gameCsMatch";
import { applyRedo, isRedoAction, waitingUpstreamRedo, WAITING_UPSTREAM_REDO, writeAbsentAudit, writeRedoAudit } from "@/lib/gameCs/absent";
import { autoPlayers, dummyIds, hasRealPlayer, fillDummyReports, settleDummyMatches } from "@/lib/gameCs/demoFill";
import type { GameCsRules } from "@/lib/gameCsRules";
import type { MahjongCsEvent } from "@/types";

/**
 * body: { csEventId, matchId, winnerId } または { csEventId, matchId, winner: "me" | "opponent" }
 * 画面は相手の lineUserId を持たない（公開DTOが落としている）ので、me / opponent をここで解決する。
 * { action: "absent", targetUserId | targetIndex, absent } は欠席: 来ない相手を欠席にすると、その時点で押した人の勝ちで確定する
 *（押す人の申告は要らない。申告済みの相手は欠席にできない）。相手が欠席（持ち越しを含む）の試合は、出席者1人の「自分の勝ち」だけで確定する。
 */
export async function handleWinnerMatchReport(req: NextRequest, rules: GameCsRules): Promise<NextResponse> {
  try {
    const userId = await requireGameUser(req);
    if (!userId) return NextResponse.json({ error: "認証が必要です" }, { status: 401 });
    const body = await req.json().catch(() => null);
    const csEventId: unknown = body?.csEventId;
    const matchId: unknown = body?.matchId;
    const auto = body?.auto === true;
    const absentAction = body?.action === "absent";
    // 欠席で確定した卓のやり直し＝申請（自分の勝ち／相手の勝ちを添える）と、同卓の人の承認（src/lib/gameCs/absent.ts の applyRedo）
    const redoAction = isRedoAction(body?.action) ? body.action : null;
    const expectedStatus: unknown = body?.expectedStatus;
    // csEventId は doc パス。厳格に検証（インジェクション対策）。
    if (typeof csEventId !== "string" || !/^[A-Za-z0-9_-]+$/.test(csEventId)) {
      return NextResponse.json({ error: "csEventId が不正です" }, { status: 400 });
    }
    if (typeof matchId !== "string" || !matchId) return NextResponse.json({ error: "matchId は必須です" }, { status: 400 });
    const side: unknown = body?.winner;
    const winnerIdIn: unknown = body?.winnerId;
    if (!auto && !absentAction && (!redoAction || redoAction === "redoRequest") && side !== "me" && side !== "opponent" && (typeof winnerIdIn !== "string" || !winnerIdIn)) {
      return NextResponse.json({ error: "勝った人を選んでください" }, { status: 400 });
    }

    const db = getDb();
    const ref = db.collection(rules.collection).doc(csEventId);
    const now = new Date().toISOString();
    let absentTarget: string | undefined;
    let selfReturn = false;
    let redoRequest: NonNullable<MahjongCsEvent["rounds"][number]["matches"][number]["redoRequest"]> | undefined;
    const result = await db.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      if (!doc.exists) return { status: 404 as const, error: "CSが見つかりません" };
      const event = doc.data() as MahjongCsEvent;
      if (!isManualCs(event)) return { status: 409 as const, error: "旧形式のCSには申告できません" };
      if (event.status !== "running" && event.status !== "finished") return { status: 409 as const, error: "対戦はまだ始まっていません" };
      const rounds = structuredClone(event.rounds ?? []);
      const round = rounds.find((r) => r.matches.some((m) => m.matchId === matchId));
      if (!round) return { status: 404 as const, error: "対象の試合が見つかりません" };
      const mi = round.matches.findIndex((m) => m.matchId === matchId);
      const match = round.matches[mi];
      if (match.players.length < (match.seats ?? []).length) return { status: 409 as const, error: "この卓はまだ全員そろっていません" };
      absentTarget = absentAction ? absentTargetId(match.players, body) : undefined;
      // 確定済み・終了済みの卓に触れるのは、欠席のやり直しの申請と承認だけ（終了した大会の決勝・3位決定戦でも）
      if (event.status === "finished" && !redoAction) return { status: 409 as const, error: "この大会は終了しています" };
      if (match.status === "completed" && !redoAction) return { status: 409 as const, error: "この卓は確定済みです" };
      // 前の卓の「来ていた」申請が承認待ちの間は、申告を受け付けない（先に結果が入ると申請を承認できなくなる）。
      // 相手を欠席にする操作も、この種目ではその場で卓が確定する＝結果の申告なので止める（欠席の取り消しは通す）
      if (!redoAction && !(absentAction && body.absent === false) && waitingUpstreamRedo(event, rounds, match)) {
        return { status: 409 as const, error: WAITING_UPSTREAM_REDO };
      }
      if ((expectedStatus === "reporting" || expectedStatus === "disputed" || expectedStatus === "completed") && match.status !== expectedStatus) {
        return { status: 409 as const, error: "卓の状態が変わりました。画面を更新してください" };
      }
      const isDemo = !!event.demoDummy && !isProduction();
      const resolveWinner = () => (side === "me" ? userId
        : side === "opponent" ? match.players.find((p) => p.lineUserId !== userId)?.lineUserId
        : winnerIdIn as string);

      if (redoAction) {
        const claim = redoAction === "redoRequest" ? resolveWinner() : undefined;
        if (redoAction === "redoRequest" && !match.players.some((p) => p.lineUserId === claim)) {
          return { status: 400 as const, error: "勝った人は同じ卓の2人から選んでください" };
        }
        const redo = applyRedo(event, rounds, match, userId, redoAction, { claim }, body?.requestedAt, now,
          { rules, isFinal: false, advance: 1 });
        if (redo.status !== 200) return redo;
        redoRequest = redo.request;
        if (!redo.approved) {
          // 申請・取り下げ・却下: 申請を書くだけ。卓・勝ち上がり・優勝・表彰は動かさない
          tx.update(ref, { rounds, updatedAt: now });
          return { status: 200 as const, matchStatus: match.status, eventStatus: event.status };
        }
        // 承認は「来ていたこと」の承認（勝敗への同意ではない）: 確定のときに入れた勝敗を空に戻し、申請者の申告だけ入れて通常の2人申告に戻す
        const { claims: _claims, ...rest } = match;
        const claimed = claimWinner({ ...rest, players: match.players.map((p) => ({ ...p, points: null, rank: null })) },
          redo.request.lineUserId, redo.request.claim ?? "");
        if (!claimed.ok) return { status: 409 as const, error: "申請の内容が正しくありません。却下してください" };
        round.matches[mi] = claimed.match;
      } else if (auto) {
        // DEV-ONLY: デモの全ダミー卓を、席順の先頭（欠席でない人）を勝者にして確定する
        if (!isDemo) return { status: 403 as const, error: "この操作はデモCSでのみ利用できます" };
        if (hasRealPlayer(event, match.players)) return { status: 409 as const, error: "実在の参加者がいる卓は自動で進められません" };
        round.matches[mi] = { ...match, status: "completed", players: autoPlayers(rules.game, match.players) };
      } else {
        // 自己申告: 同卓者であること必須（他人の卓は操作不可）。
        if (!match.players.some((p) => p.lineUserId === userId)) {
          return { status: 403 as const, error: "自分が参加していない卓は申告できません" };
        }
        if (absentAction) {
          const on = body.absent !== false;
          const marked = markAbsent(match.players, userId, absentTarget, on, (p) => match.claims?.[p.lineUserId] != null, false, false,
            { returnedIds: match.returnedIds, redoApproved: match.redoApproved });
          if (!marked.ok) return { status: marked.status, error: marked.error };
          if (on) {
            // 相手を欠席にしたら、その時点で押した人の勝ちで確定する（途中の申告は残さない）
            const { claims: _claims, ...rest } = match;
            round.matches[mi] = { ...rest, status: "completed", players: settleWinner(marked.players, userId) };
          } else {
            round.matches[mi] = { ...match, players: marked.players };
          }
        } else {
          selfReturn = match.players.some((p) => p.lineUserId === userId && p.absent);
          const claimed = claimWinner(match, userId, resolveWinner() ?? "");
          if (!claimed.ok) {
            return { status: 400 as const, error: claimed.reason === "absentOpponent"
              ? "相手は欠席です。自分の勝ちだけ申告できます" : "勝った人は同じ卓の2人から選んでください" };
          }
          // 欠席から申告で戻った人は、この卓でほかの人を欠席にできない
          round.matches[mi] = selfReturn ? { ...claimed.match, returnedIds: [...(match.returnedIds ?? []), userId] } : claimed.match;
        }
      }

      // DEV-ONLY デモ補完: 相手がダミーなら、申告した人と同じ勝者をダミーの申告として入れる
      if (isDemo) round.matches[mi] = fillDummyReports(rules.game, round.matches[mi], dummyIds(event));
      const matchStatus = round.matches[mi].status;
      let status: MahjongCsEvent["status"] = event.status; // 上の絞り込みで "running" に狭まるのを戻す
      let nextRounds = rounds;
      const extra: Partial<MahjongCsEvent> = {};
      if (matchStatus === "completed") {
        let done = afterMatchCompleted(event, rounds, matchId);
        // DEV-ONLY: 席のそろった全員ダミーの卓を続けて確定する
        if (isDemo) done = settleDummyMatches(rules.game, event, done);
        nextRounds = done.rounds;
        status = done.status;
        // 表彰は確定した卓ではなく rounds 全体から（3位決定戦が最後に確定することがある）
        if (status === "finished") Object.assign(extra, { championId: done.championId ?? null, podium: winnerPodium(nextRounds) });
      } else if (event.status === "finished") {
        // 終了していた大会の卓が未確定に戻った: 進行中に戻し、優勝・表彰を消す
        status = "running";
        Object.assign(extra, { championId: null, podium: null });
      }
      tx.update(ref, { rounds: nextRounds, status, ...extra, updatedAt: now });
      // 応答に同卓者の lineUserId は出さない。画面は res.ok と status しか見ない
      return { status: 200 as const, matchStatus, eventStatus: status };
    });
    if (result.status !== 200) return NextResponse.json({ error: result.error }, { status: result.status });
    if (absentAction && absentTarget) await writeAbsentAudit(rules, userId, csEventId, matchId, absentTarget, body.absent !== false);
    // 欠席にされた本人が申告して欠席を外した（確定済みの結果を覆すこともある）ので、本人の操作として残す
    if (selfReturn) await writeAbsentAudit(rules, userId, csEventId, matchId, userId, false);
    if (redoAction && redoRequest) await writeRedoAudit(rules, userId, csEventId, matchId, redoAction, redoRequest);
    return NextResponse.json({ success: true, status: result.matchStatus, eventStatus: result.eventStatus });
  } catch (error) {
    console.error(`[${rules.game}/cs/match] PATCH error:`, error);
    return NextResponse.json({ error: "結果の反映に失敗しました" }, { status: 500 });
  }
}

/**
 * CS（管理者向け）の障害時の手修正の本体。種目の違いは GameCsRules で受ける。
 * 麻雀の /api/admin/mahjong/cs/[csEventId]/fix から移したもの。麻雀の処理は変えない。
 */
import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getDb } from "@/lib/firebaseAdmin";
import { checkAdminAuth } from "@/lib/adminAuth";
import { validateCsMatch, isRoundComplete, advanceCsRound } from "@/lib/mahjongCs";
import { afterMatchCompleted } from "@/lib/mahjongCsBracket";
import { isManualCs } from "@/lib/mahjongCsEntry";
import { cutsFor, evaluateScoreMatch, podiumOf, present } from "@/lib/gameCsMatch";
import { settleWinner, winnerPodium } from "@/lib/gameCsWinnerMatch";
import { writeAuditLog } from "@/lib/auditLog";
import type { GameCsRules } from "@/lib/gameCsRules";
import type { MahjongCsEvent } from "@/types";

type Ctx = { params: Promise<{ csEventId: string }> };

/**
 * POST /api/admin/{game}/cs/[csEventId]/fix — 障害時の管理者手修正
 * body:
 *  { action: "resetBracket" }
 *      … 新方式は編成を保持してclosedへ戻す（rounds空・championId削除。podium を書く種目はそれも削除）。
 *        旧方式はsetupへ戻し、確定日到来で予選が再生成される。
 *  { action: "editMatch", matchId, results: [{ lineUserId, points, rank }] }（麻雀）
 *  { action: "editMatch", matchId, results: [{ lineUserId, points, tiebreakPoints? }] }（点数を申告する種目）
 *  { action: "editMatch", matchId, winnerId }（勝った人を申告する種目＝ビリヤード。食い違い・相手待ちの卓も確定できる）
 *      … 指定試合の結果を管理者が上書き確定。新方式は後続ラウンドを保持して札の席を再充填
 *        （次の卓が申告済みなら409）。旧方式は以降のラウンドを破棄して整合を取り直す。
 */
export async function handleAdminCsFix(req: NextRequest, { params }: Ctx, rules: GameCsRules): Promise<NextResponse> {
  const admin = await checkAdminAuth(req);
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { csEventId } = await params;
  if (!/^[A-Za-z0-9_-]+$/.test(csEventId)) {
    return NextResponse.json({ error: "csEventId が不正です" }, { status: 400 });
  }
  const body = await req.json().catch(() => null);
  const action: unknown = body?.action;
  const db = getDb();
  const ref = db.collection(rules.collection).doc(csEventId);
  const now = new Date().toISOString();

  try {
    if (action === "resetBracket") {
      const out = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return { status: 404 as const, error: "CSが見つかりません" };
        const event = snap.data() as MahjongCsEvent;
        if (isManualCs(event)) {
          if (event.status !== "running" && event.status !== "finished") {
            return { status: 409 as const, error: "現在の状態ではこの操作はできません" };
          }
          tx.update(ref, { status: "closed", rounds: [], championId: FieldValue.delete(),
            ...(rules.writesPodium ? { podium: FieldValue.delete() } : {}), updatedAt: now });
          return { status: 200 as const, eventType: "cs.bracketReopened" as const };
        }
        // 旧方式を setup に戻して自動再生成に任せるのは麻雀だけ。他種目は自動生成を止めたので結果が空のまま消える
        if (rules.game !== "mahjong") return { status: 409 as const, error: "旧形式のCSは変更できません" };
        tx.update(ref, { rounds: [], status: "setup", championId: null, updatedAt: now });
        return { status: 200 as const, eventType: "cs.reset" as const };
      });
      if (out.status !== 200) return NextResponse.json({ error: out.error }, { status: out.status });
      await writeAuditLog({ eventType: out.eventType, actor: admin, target: {}, meta: { csEventId } });
      return NextResponse.json({ success: true });
    }

    if (action === "editMatch") {
      const matchId: unknown = body?.matchId;
      const winner = rules.report === "winner";
      const winnerId: unknown = body?.winnerId;
      if (winner && (typeof winnerId !== "string" || !winnerId)) {
        return NextResponse.json({ error: "勝った人を選んでください" }, { status: 400 });
      }
      // 勝者を選ぶ種目は results を使わない
      const results: unknown = winner ? [] : body?.results;
      if (typeof matchId !== "string" || !Array.isArray(results)) {
        return NextResponse.json({ error: "matchId と results が必要です" }, { status: 400 });
      }

      if (rules.game !== "mahjong") {
        // 点数を申告する種目（ポーカー・ダーツ）: points と、必要なら tiebreakPoints を管理者が入れる。
        // 勝った人を申告する種目（ビリヤード）: 管理者が勝者を選ぶ
        const byId = new Map<string, { points: number; tiebreakPoints?: number[] }>();
        for (const r of results) {
          const points = Number(r?.points);
          const tb = r?.tiebreakPoints;
          if (!Number.isInteger(points) || points < 0 || points > 1_000_000
            || (tb !== undefined && (!Array.isArray(tb) || !tb.every((v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1_000_000)))) {
            return NextResponse.json({ error: `${rules.scoreLabel}は0〜1,000,000の整数で入力してください` }, { status: 400 });
          }
          byId.set(String(r?.lineUserId), { points, ...(tb ? { tiebreakPoints: tb as number[] } : {}) });
        }
        const out = await db.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists) return { status: 404 as const, error: "CSが見つかりません" };
          const event = snap.data() as MahjongCsEvent;
          if (!isManualCs(event)) return { status: 409 as const, error: "旧形式のCSは変更できません" };
          if (event.status !== "running" && event.status !== "finished") {
            return { status: 409 as const, error: "現在の状態ではこの操作はできません" };
          }
          const rounds = structuredClone(event.rounds ?? []);
          const ri = rounds.findIndex((r) => r.matches.some((m) => m.matchId === matchId));
          if (ri < 0) return { status: 404 as const, error: "対象の試合が見つかりません" };
          const round = rounds[ri];
          const match = round.matches.find((m) => m.matchId === matchId)!;
          // 札の席がまだ埋まっていない（席数は卓ごとに違うので 4 と比べない）
          if (match.players.length < (match.seats ?? []).length) return { status: 409 as const, error: "この卓はまだ全員そろっていません" };
          if (winner) {
            if (!match.players.some((p) => p.lineUserId === winnerId)) {
              return { status: 400 as const, error: "勝った人は同じ卓の2人から選んでください" };
            }
            // 管理者が結果を入れた卓は欠席の印を外す（管理者の入力を正とする）
            match.players = settleWinner(match.players.map(present), winnerId as string);
            // 管理者の確定を正とし、食い違っていた申告は残さない
            delete match.claims;
          } else {
            if (match.players.some((p) => !byId.has(p.lineUserId))) return { status: 400 as const, error: "同卓者全員分の結果を入力してください" };
            const ev = evaluateScoreMatch(
              // 管理者の入力を正とし、省略した tiebreakPoints は前回の申告を残さず消す
              match.players.map((p) => ({ ...present(p), points: byId.get(p.lineUserId)!.points, tiebreakPoints: byId.get(p.lineUserId)!.tiebreakPoints })),
              cutsFor(ri === rounds.length - 1, match.advanceCount ?? round.advanceCount));
            if (ev.status !== "completed") {
              return { status: 400 as const, error: `通過の境目が同点です。${rules.tiebreakLabel}の結果も入力してください` };
            }
            match.players = ev.players;
          }
          match.status = "completed";
          let completed;
          try {
            completed = afterMatchCompleted(event, rounds, matchId);
          } catch (error) {
            if (error instanceof Error && error.message === "DOWNSTREAM_REPORTED") {
              return { status: 409 as const,
                error: "次の卓に結果が入っているため修正できません。直すには「編成に戻す」でやり直してください（記録済みの結果は消えます）" };
            }
            throw error;
          }
          const finished = completed.status === "finished";
          tx.update(ref, {
            rounds: completed.rounds, status: completed.status,
            // 勝者申告の表彰は確定した卓ではなく rounds 全体から（3位決定戦を最後に直すことがある）
            ...(finished ? { championId: completed.championId ?? null,
              podium: winner ? winnerPodium(completed.rounds)
                // 決勝卓から出す（手前の卓を直した結果、欠席の連鎖で大会が終わることがある）
                : podiumOf(completed.rounds[completed.rounds.length - 1].matches[0].players) } : {}),
            updatedAt: now,
          });
          return { status: 200 as const, championId: completed.championId ?? null };
        });
        if (out.status !== 200) return NextResponse.json({ error: out.error }, { status: out.status });
        await writeAuditLog({ eventType: "cs.matchEdited", actor: admin, target: {}, meta: { csEventId, matchId } });
        return NextResponse.json({ success: true, championId: out.championId });
      }

      if (results.some((r) => typeof r?.points !== "number" || !Number.isFinite(r.points)
        || r?.rank == null || r.rank === "")) {
        return NextResponse.json({ error: "点数と順位をすべて入力してください" }, { status: 400 });
      }
      if (results.some((r) => {
        const points = Number(r?.points);
        return !Number.isInteger(points) || points % 100 !== 0 || points < -200000 || points > 200000;
      })) {
        return NextResponse.json({ error: "点数は100点単位の整数で入力してください" }, { status: 400 });
      }
      const byId = new Map<string, { points: number; rank: number }>(
        results.map((r) => [String(r?.lineUserId), { points: Number(r?.points), rank: Number(r?.rank) }])
      );

      const out = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return { status: 404 as const, error: "CSが見つかりません" };
        const event = snap.data() as MahjongCsEvent;
        if (isManualCs(event) && event.status !== "running" && event.status !== "finished") {
          return { status: 409 as const, error: "現在の状態ではこの操作はできません" };
        }
        const rounds = isManualCs(event) ? structuredClone(event.rounds ?? []) : event.rounds ?? [];
        let ri = -1;
        let mi = -1;
        for (let i = 0; i < rounds.length; i++) {
          const j = rounds[i].matches.findIndex((m) => m.matchId === matchId);
          if (j >= 0) { ri = i; mi = j; break; }
        }
        if (ri < 0) return { status: 404 as const, error: "対象の試合が見つかりません" };
        const round = rounds[ri];
        const match = round.matches[mi];

        if (isManualCs(event) && match.players.length < 4) {
          return { status: 409 as const, error: "この卓はまだ全員そろっていません" };
        }
        if (match.players.some((p) => !byId.has(p.lineUserId))) {
          return { status: 400 as const, error: "同卓者全員分の結果を入力してください" };
        }
        match.players = match.players.map((p) => {
          const r = byId.get(p.lineUserId)!;
          return { ...present(p), points: r.points, rank: r.rank };
        });
        const v = validateCsMatch(match.players);
        if (!v.ok) return { status: 400 as const, error: v.error };
        match.status = "completed";

        if (isManualCs(event)) {
          let completed;
          try {
            completed = afterMatchCompleted(event, rounds, matchId);
          } catch (error) {
            if (error instanceof Error && error.message === "DOWNSTREAM_REPORTED") {
              return { status: 409 as const,
                error: "次の卓に結果が入っているため修正できません。" +
                  "直すには「編成に戻す」でやり直してください（記録済みの結果は消えます）" };
            }
            throw error;
          }
          tx.update(ref, { ...completed, updatedAt: now });
          return { status: 200 as const, championId: completed.championId ?? null };
        }

        // この結果に依存する後続ラウンドは破棄し、整合を取り直す。
        const trimmed = rounds.slice(0, ri + 1);
        let championId: string | null = null;
        let status = event.status;
        if (isRoundComplete(round)) {
          if (round.type === "final") {
            const winner = round.matches.flatMap((m) => m.players).find((p) => p.rank === 1);
            championId = winner?.lineUserId ?? null;
            status = "finished";
          } else {
            const next = advanceCsRound(round);
            if (next) trimmed.push(next);
            status = "running";
          }
        } else {
          status = "running";
        }
        tx.update(ref, { rounds: trimmed, status, championId, updatedAt: now });
        return { status: 200 as const, championId };
      });

      if (out.status !== 200) return NextResponse.json({ error: out.error }, { status: out.status });
      await writeAuditLog({ eventType: "cs.matchEdited", actor: admin, target: {}, meta: { csEventId, matchId } });
      return NextResponse.json({ success: true, championId: out.championId });
    }

    return NextResponse.json({ error: "action が不正です" }, { status: 400 });
  } catch (error) {
    console.error(`[admin/${rules.game}/cs/:id/fix] error:`, error);
    return NextResponse.json({ error: "手修正に失敗しました" }, { status: 500 });
  }
}

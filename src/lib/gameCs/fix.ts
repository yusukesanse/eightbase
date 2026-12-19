/**
 * CS（管理者向け）の障害時の手修正の本体。種目の違いは GameCsRules で受ける。
 * 麻雀の /api/admin/mahjong/cs/[csEventId]/fix から移したもの。麻雀の処理は変えない。
 */
import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getDb } from "@/lib/firebaseAdmin";
import { checkAdminAuth } from "@/lib/adminAuth";
import { validateCsMatch, isRoundComplete, advanceCsRound } from "@/lib/mahjongCs";
import { afterMatchCompleted, downstreamReported, hasResult } from "@/lib/mahjongCsBracket";
import { HANCHAN_MAX, hanchanCountOf } from "@/lib/gameCs/mahjongHanchan";
import { isManualCs } from "@/lib/mahjongCsEntry";
import { asAbsent, cutsFor, dropTiebreak, evaluateScoreMatch, podiumOf, present, withPoints } from "@/lib/gameCsMatch";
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
 *  { action: "setHanchan", matchId, count, clear? }（麻雀の新方式・進行中だけ。申告が入っている卓は clear: true が要る＝画面で「申告が消えます」を確かめた）
 *      … その試合の半荘の回数（1〜99。HANCHAN_MAX）を決める。席がまだ埋まっていない卓でも変えられる。
 *        申告が入っている卓で変えると、その卓の申告（持ち点・半荘ごとの持ち点・選んだ着順・着順）を消して申告待ちに戻す（欠席の印は残す）。
 *        確定済みの卓と、次の卓に結果が入っている卓は 409。「編成に戻す」と回数は消える（1回に戻る）。
 *        半荘が複数の試合の editMatch は、各人の「持ち点の合計」と着順を入れる（合計は 100,000 × 回数。半荘ごとの値は消える）。
 *      … 結果を入れた人の欠席は外れる。editMatch に absentUserIds: [lineUserId] を付けると、その人たちは値なし・欠席のまま確定する
 *        （results には欠席でない人だけ入れる。麻雀は合計を見ない。ビリヤードは欠席でない方が勝者で winnerId は要らない）。新方式だけ。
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

    if (action === "setHanchan") {
      const matchId: unknown = body?.matchId;
      const count: unknown = body?.count;
      if (rules.game !== "mahjong") return NextResponse.json({ error: "半荘の回数は麻雀のCSだけ設定できます" }, { status: 409 });
      if (typeof matchId !== "string" || typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > HANCHAN_MAX) {
        return NextResponse.json({ error: `半荘の回数は1〜${HANCHAN_MAX}回で入れてください` }, { status: 400 });
      }
      const out = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return { status: 404 as const, error: "CSが見つかりません" };
        const event = snap.data() as MahjongCsEvent;
        if (!isManualCs(event)) return { status: 409 as const, error: "旧形式のCSは変更できません" };
        if (event.status !== "running") return { status: 409 as const, error: "進行中のCSだけ変更できます" };
        const rounds = structuredClone(event.rounds ?? []);
        const match = rounds.flatMap((r) => r.matches).find((m) => m.matchId === matchId);
        if (!match) return { status: 404 as const, error: "対象の試合が見つかりません" };
        if (match.status === "completed") return { status: 409 as const, error: "確定済みの試合は変えられません" };
        if (downstreamReported(rounds, matchId)) return { status: 409 as const, error: "次の卓に結果が入っているため変えられません" };
        const from = hanchanCountOf(match);
        // 回数が変わると入っている申告は使えない（個数が合わない）ので、まとめて消して申告待ちに戻す
        const cleared = hasResult(match);
        // 画面が古いまま（確認に「申告が消えます」と出ていない）送られた変更では消さない。取り直して選び直してもらう
        if (cleared && body?.clear !== true) return { status: 409 as const, error: "申告が入っています。もう一度選んでください" };
        if (cleared) {
          match.players = match.players.map((p) => {
            const { hanchanPoints: _hanchanPoints, ...rest } = dropTiebreak(p);
            return { ...rest, points: null, rank: null };
          });
          match.status = "reporting";
        }
        // 1回は未設定に戻す（今までの卓と同じ形）
        if (count === 1) delete match.hanchanCount; else match.hanchanCount = count;
        tx.update(ref, { rounds, updatedAt: now });
        return { status: 200 as const, from, cleared };
      });
      if (out.status !== 200) return NextResponse.json({ error: out.error }, { status: out.status });
      // cleared＝入っていた申告を消した
      await writeAuditLog({ eventType: "cs.hanchanSet", actor: admin, target: {}, meta: { csEventId, matchId, from: out.from, count, cleared: out.cleared } });
      return NextResponse.json({ success: true, cleared: out.cleared });
    }

    if (action === "editMatch") {
      const matchId: unknown = body?.matchId;
      const winner = rules.report === "winner";
      const winnerId: unknown = body?.winnerId;
      const absentIn: unknown = body?.absentUserIds ?? [];
      if (!Array.isArray(absentIn) || !absentIn.every((id) => typeof id === "string")) {
        return NextResponse.json({ error: "absentUserIds が不正です" }, { status: 400 });
      }
      const absentIds = new Set<string>(absentIn);
      const NOT_IN_MATCH = { status: 400 as const, error: "欠席にする人が同じ卓にいません" };
      if (winner && absentIds.size === 0 && (typeof winnerId !== "string" || !winnerId)) {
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
          // 管理者の入力を正とする: 出ていた申請と「欠席から戻った人」の印は残さない
          delete match.redoRequest;
          delete match.returnedIds; delete match.redoApproved; delete match.redoRejectedIds;
          // 札の席がまだ埋まっていない（席数は卓ごとに違うので 4 と比べない）
          if (match.players.length < (match.seats ?? []).length) return { status: 409 as const, error: "この卓はまだ全員そろっていません" };
          if ([...absentIds].some((id) => !match.players.some((p) => p.lineUserId === id))) return NOT_IN_MATCH;
          // 管理者の入力を正とする: 結果を入れた人の欠席は外し、absentUserIds の人は値なし・欠席のまま
          const marked = match.players.map((p) => (absentIds.has(p.lineUserId) ? asAbsent(p, "admin") : present(p)));
          if (winner) {
            const here = marked.filter((p) => !p.absent);
            if (here.length === 0) {
              // 両者欠席: 席順で順位を付ける（勝ち上がりの自動確定と同じ）
              match.players = marked.map((p, i) => ({ ...p, rank: i + 1 }));
            } else {
              // 片方が欠席なら欠席でない方が勝者（勝者は選ばなくてよい）
              const id = here.length === 1 ? here[0].lineUserId : winnerId;
              if (here.length === 1 && typeof winnerId === "string" && winnerId && winnerId !== id) {
                return { status: 400 as const, error: "欠席の人を勝者にはできません" };
              }
              if (!here.some((p) => p.lineUserId === id)) {
                return { status: 400 as const, error: "勝った人は同じ卓の2人から選んでください" };
              }
              match.players = settleWinner(marked, id as string);
            }
            // 管理者の確定を正とし、食い違っていた申告は残さない
            delete match.claims;
          } else {
            if (marked.some((p) => !p.absent && !byId.has(p.lineUserId))) return { status: 400 as const, error: "同卓者全員分の結果を入力してください" };
            const ev = evaluateScoreMatch(
              // 管理者の入力を正とし、省略した tiebreakPoints は前回の申告を残さず消す
              marked.map((p) => (p.absent ? p : { ...p, points: byId.get(p.lineUserId)!.points, tiebreakPoints: byId.get(p.lineUserId)!.tiebreakPoints })),
              cutsFor(ri === rounds.length - 1, match.advanceCount ?? round.advanceCount, match.advanceCuts));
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
      // 範囲は卓の半荘の回数ぶん（卓を読んでから確かめる）。ここでは100点単位の整数かだけ
      const POINTS_ERROR = "点数は100点単位の整数で入力してください";
      if (results.some((r) => !Number.isInteger(Number(r?.points)) || Number(r?.points) % 100 !== 0)) {
        return NextResponse.json({ error: POINTS_ERROR }, { status: 400 });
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
        // 管理者の入力を正とする: 出ていた申請と「欠席から戻った人」の印は残さない
        delete match.redoRequest;
        delete match.returnedIds; delete match.redoApproved; delete match.redoRejectedIds;

        if (isManualCs(event) && match.players.length < 4) {
          return { status: 409 as const, error: "この卓はまだ全員そろっていません" };
        }
        // 半荘が複数の試合は「持ち点の合計」を入れる: 範囲と合計は回数ぶん。旧方式は回数を持たない（常に1）
        const count = isManualCs(event) ? hanchanCountOf(match) : 1;
        if ([...byId.values()].some((r) => Math.abs(r.points) > 200000 * count)) return { status: 400 as const, error: POINTS_ERROR };
        if (absentIds.size > 0 && !isManualCs(event)) return { status: 409 as const, error: "旧形式のCSでは欠席を指定できません" };
        if ([...absentIds].some((id) => !match.players.some((p) => p.lineUserId === id))) return NOT_IN_MATCH;
        if (match.players.some((p) => !absentIds.has(p.lineUserId) && !byId.has(p.lineUserId))) {
          return { status: 400 as const, error: "同卓者全員分の結果を入力してください" };
        }
        if (absentIds.size > 0) {
          // 欠席のまま確定: 合計は見ない。出席者は 1位から順に、持ち点の高い人が上。欠席者は持ち点なしでその後ろ（席順）
          const here = match.players.filter((p) => !absentIds.has(p.lineUserId))
            .map((p) => ({ ...withPoints(p, byId.get(p.lineUserId)!.points), rank: byId.get(p.lineUserId)!.rank }))
            .sort((a, b) => a.rank - b.rank);
          if (here.some((p, i) => p.rank !== i + 1 || (i > 0 && (p.points as number) > (here[i - 1].points as number)))) {
            return { status: 400 as const, error: "欠席でない人の順位は1位から順に付け、持ち点の高い人を上にしてください" };
          }
          match.players = [...here, ...match.players.filter((p) => absentIds.has(p.lineUserId))
            .map((p, i) => ({ ...asAbsent(p, "admin"), rank: here.length + i + 1 }))];
        } else {
          match.players = match.players.map((p) => {
            const r = byId.get(p.lineUserId)!;
            return { ...present(p), points: r.points, rank: r.rank };
          });
          const v = validateCsMatch(match.players, 100000 * count);
          if (!v.ok) return { status: 400 as const, error: v.error };
        }
        // 管理者が入れた合計を正とする: 半荘ごとの値は残さない（合計と食い違う値を画面に出さない）
        match.players = match.players.map(({ hanchanPoints: _hanchanPoints, ...p }) => p);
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

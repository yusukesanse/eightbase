/**
 * 点数を申告する種目（ポーカー・ダーツ）のCS申告。各自が自分の値だけを送り、卓の全員がそろったら確定。
 * 通過の境目（決勝は金銀銅の境目）に同点があれば、その人たちだけ追加勝負の値を送る。
 * 同じ PATCH に { action: "absent", targetUserId | targetIndex, absent } を送ると、同卓の人が来ない人を欠席にできる
 *（欠席者はその卓で最下位。値が無くても卓の確定を妨げない）。欠席にされた本人が申告すれば欠席は外れる。
 * 欠席で確定した卓は、本人の申請（action: redoRequest）を同卓の欠席でなかった人が承認（redoApprove）したときだけ評価し直す
 *（src/lib/gameCs/absent.ts の applyRedo。決勝が未確定に戻ったら大会を進行中に戻す）。
 * 並行申告の取りこぼしを防ぐため transaction 内で更新する。麻雀は /api/mahjong/cs/match。
 */
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/firebaseAdmin";
import { requireGameUser } from "@/lib/auth";
import { isProduction } from "@/lib/env";
import { isManualCs } from "@/lib/mahjongCsEntry";
import { afterMatchCompleted } from "@/lib/mahjongCsBracket";
import {
  absentTargetId, cutsFor, evaluateScoreMatch, markAbsent, podiumOf, present, rejoin, reportedIn, sameTieGroup, withPoints, withTiebreak,
} from "@/lib/gameCsMatch";
import { applyRedo, isRedoAction, waitingUpstreamRedo, WAITING_UPSTREAM_REDO, withRedoValue, writeAbsentAudit, writeRedoAudit } from "@/lib/gameCs/absent";
import { autoPlayers, dummyIds, hasRealPlayer, fillDummyReports, settleDummyMatches } from "@/lib/gameCs/demoFill";
import type { GameCsRules } from "@/lib/gameCsRules";
import type { MahjongCsEvent } from "@/types";

const MAX_POINTS = 1_000_000;

export async function handleScoreMatchReport(req: NextRequest, rules: GameCsRules): Promise<NextResponse> {
  try {
    const userId = await requireGameUser(req);
    if (!userId) return NextResponse.json({ error: "認証が必要です" }, { status: 401 });
    const body = await req.json().catch(() => null);
    const csEventId: unknown = body?.csEventId;
    const matchId: unknown = body?.matchId;
    const auto = body?.auto === true;
    const absentAction = body?.action === "absent";
    const redoAction = isRedoAction(body?.action) ? body.action : null;
    // 画面で見ていた卓の状態。送られたときだけ照合する（シートを開いている間に追加勝負へ変わった値を終了時の値として保存しない）
    const expectedStatus: unknown = body?.expectedStatus;
    // csEventId は doc パス。厳格に検証（インジェクション対策）。
    if (typeof csEventId !== "string" || !/^[A-Za-z0-9_-]+$/.test(csEventId)) {
      return NextResponse.json({ error: "csEventId が不正です" }, { status: 400 });
    }
    if (typeof matchId !== "string" || !matchId) return NextResponse.json({ error: "matchId は必須です" }, { status: 400 });
    const points = Number(body?.points);
    // 申請（redoRequest）の値は、追加勝負を出さずに欠席にされた人（持ち点あり）には要らない。送られたときだけ確かめる
    const needsPoints = redoAction ? redoAction === "redoRequest" && body?.points !== undefined : !auto && !absentAction;
    if (needsPoints && (!Number.isInteger(points) || points < 0 || points > MAX_POINTS)) {
      return NextResponse.json({ error: `${rules.scoreLabel}は0〜1,000,000の整数で入力してください` }, { status: 400 });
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
      const ri = rounds.findIndex((r) => r.matches.some((m) => m.matchId === matchId));
      if (ri < 0) return { status: 404 as const, error: "対象の試合が見つかりません" };
      const round = rounds[ri];
      const match = round.matches.find((m) => m.matchId === matchId)!;
      if (match.players.length < (match.seats ?? []).length) return { status: 409 as const, error: "この卓はまだ全員そろっていません" };
      absentTarget = absentAction ? absentTargetId(match.players, body) : undefined;
      // 確定済み・終了済みの卓に触れるのは、欠席のやり直しの申請と承認だけ（終了した大会の決勝でも）
      if (event.status === "finished" && !redoAction) return { status: 409 as const, error: "この大会は終了しています" };
      if (match.status === "completed" && !redoAction) return { status: 409 as const, error: "この卓は確定済みです" };
      // 前の卓の「来ていた」申請が承認待ちの間は、申告を受け付けない（先に結果が入ると申請を承認できなくなる）
      if (!redoAction && !absentAction && waitingUpstreamRedo(event, rounds, match)) return { status: 409 as const, error: WAITING_UPSTREAM_REDO };
      if ((expectedStatus === "reporting" || expectedStatus === "tiebreak" || expectedStatus === "completed") && match.status !== expectedStatus) {
        return { status: 409 as const, error: "卓の状態が変わりました。画面を更新してください" };
      }
      const cuts = cutsFor(ri === rounds.length - 1, match.advanceCount ?? round.advanceCount);
      const isDemo = !!event.demoDummy && !isProduction();

      if (redoAction) {
        const redo = applyRedo(event, rounds, match, userId, redoAction, body?.points !== undefined ? { points } : {}, body?.requestedAt, now,
          { rules, isFinal: ri === rounds.length - 1, advance: match.advanceCount ?? round.advanceCount });
        if (redo.status !== 200) return redo;
        redoRequest = redo.request;
        if (!redo.approved) {
          // 申請・取り下げ・却下: 申請を書くだけ。卓・勝ち上がり・優勝・表彰は動かさない
          tx.update(ref, { rounds, updatedAt: now });
          return { status: 200 as const, matchStatus: match.status, eventStatus: event.status };
        }
        // 承認: 申請者の欠席を外して値を入れる。持ち点のある人（追加勝負を出さずに欠席にされた）は持ち点をそのままに追加勝負へ戻す
        match.players = withRedoValue(match.players, redo.request);
      } else if (auto) {
        // DEV-ONLY: デモの全ダミー卓を、並び順に重ならない値で確定する
        if (!isDemo) return { status: 403 as const, error: "この操作はデモCSでのみ利用できます" };
        if (hasRealPlayer(event, match.players)) return { status: 409 as const, error: "実在の参加者がいる卓は自動で進められません" };
        match.players = autoPlayers(rules.game, match.players);
      } else {
        // 自己申告: 同卓者であること必須（他人の結果は操作不可）。
        const me = match.players.find((p) => p.lineUserId === userId);
        if (!me) return { status: 403 as const, error: "自分が参加していない卓は申告できません" };
        if (absentAction) {
          // 来ない人を欠席にする／取り消す。このあとの判定は申告と同じ（最後の未申告者を欠席にした時点で卓が確定する）。
          // 追加勝負の途中は、今の回の値を出していない対象者も欠席にできる（押せるのは出し終えた人）
          const pre = evaluateScoreMatch(match.players, cuts);
          const marked = markAbsent(match.players, userId, absentTarget, body.absent !== false,
            reportedIn(pre), true, match.status === "tiebreak", { returnedIds: match.returnedIds, redoApproved: match.redoApproved, sameGroup: sameTieGroup(pre) });
          if (!marked.ok) return { status: marked.status, error: marked.error };
          match.players = marked.players;
        } else if (me.absent) {
          if (match.status === "tiebreak" && me.points != null) {
            // 追加勝負の値を出さずに欠席にされた人: 持ち点は書き直させない。今の回の値を出せば欠席が外れる
            const back = match.players.map((p) => (p === me ? present(p) : p));
            const level = evaluateScoreMatch(back, cuts).tiebreakLevel[userId];
            if (!level || body?.tiebreakRound !== level) return { status: 409 as const, error: "画面が古くなっています。更新してください" };
            match.players = withTiebreak(back, userId, level, points);
          } else {
            // 来なかった人が遅れて来て申告: 卓が追加勝負中でも持ち点として入れ、欠席を外す（追加勝負は最初からやり直す）
            match.players = rejoin(match.players, userId, points);
          }
          selfReturn = true;
          // 戻った人は、この卓でほかの人を欠席にできない
          match.returnedIds = [...(match.returnedIds ?? []), userId];
        } else if (match.status === "tiebreak") {
          const pre = evaluateScoreMatch(match.players, cuts);
          const level = pre.tiebreakLevel[userId];
          if (!level) return { status: 409 as const, error: `${rules.tiebreakLabel}の対象ではありません` };
          // 回番号（1始まり）が今の回と違う＝古い画面からの送信。次の回の値として保存しない
          if (body?.tiebreakRound !== level) return { status: 409 as const, error: "画面が古くなっています。更新してください" };
          match.players = withTiebreak(match.players, userId, level, points);
        } else {
          // 書き直したら、その人が前に出した追加勝負の値は残さない
          match.players = match.players.map((p) => (p.lineUserId === userId ? withPoints(p, points) : p));
        }
      }

      // DEV-ONLY デモ補完: 実在の人が全員申告し終えたら、同卓の未申告のダミーへ固定の値を入れる（実在の人の値は変えない）
      if (isDemo) match.players = fillDummyReports(rules.game, match, dummyIds(event)).players;
      const ev = evaluateScoreMatch(match.players, cuts);
      match.players = ev.players;
      match.status = ev.status; // afterMatchCompleted は match.status === "completed" を見るので先に入れる
      let status: MahjongCsEvent["status"] = event.status; // 上の絞り込みで "running" に狭まるのを戻す
      let championId = event.championId ?? null;
      let nextRounds = rounds;
      const extra: Partial<MahjongCsEvent> = {};
      if (ev.status === "completed") {
        let done = afterMatchCompleted(event, rounds, matchId);
        // DEV-ONLY: 席のそろった全員ダミーの卓を続けて確定する
        if (isDemo) done = settleDummyMatches(rules.game, event, done);
        nextRounds = done.rounds;
        status = done.status;
        if (status === "finished") {
          championId = done.championId ?? null;
          // 表彰は「いま申告した卓」ではなく決勝卓から（欠席の連鎖で、予選の申告から大会が終わることがある）
          if (rules.writesPodium) extra.podium = podiumOf(nextRounds[nextRounds.length - 1].matches[0].players);
        }
      } else if (event.status === "finished") {
        // 終了していた大会の決勝が未確定に戻った: 進行中に戻し、優勝・表彰を消す
        status = "running";
        Object.assign(extra, { championId: null, ...(rules.writesPodium ? { podium: null } : {}) });
      }
      tx.update(ref, { rounds: nextRounds, status, ...(status === "finished" ? { championId } : {}), ...extra, updatedAt: now });
      // 応答に同卓者の lineUserId（tiebreakIds・championId）は出さない。画面は res.ok と status しか見ない
      return { status: 200 as const, matchStatus: ev.status, eventStatus: status };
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

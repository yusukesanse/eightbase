import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/firebaseAdmin";
import { requireGameUser } from "@/lib/auth";
import { isProduction } from "@/lib/env";
import { advanceCsRound, isRoundComplete, validateCsMatch } from "@/lib/mahjongCs";
import { afterMatchCompleted } from "@/lib/mahjongCsBracket";
import { isManualCs } from "@/lib/mahjongCsEntry";
import {
  absentTargetId, dropTiebreak, evaluateMahjongMatch, mahjongTotalMessage, markAbsent, present, rejoin, reportedIn, sameTieGroup, tieRankOptions, withPoints, withTiebreak,
} from "@/lib/gameCsMatch";
import { applyRedo, isRedoAction, waitingUpstreamRedo, WAITING_UPSTREAM_REDO, withRedoValue, writeAbsentAudit, writeRedoAudit } from "@/lib/gameCs/absent";
import { hanchanCountOf, parseHanchanPoints, sumOf } from "@/lib/gameCs/mahjongHanchan";
import { MAHJONG_CS_RULES } from "@/lib/gameCsRules";
import { MAHJONG_TABLE_TOTAL, type MahjongCsEvent, type MahjongCsMatch } from "@/types";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/mahjong/cs/match  — CS結果の自己申告（本番・デモ共通）
 *
 * リーグ申告と同じ「自己申告」方式: 各ユーザーは自分の結果だけを送る（他人の結果は操作不可）。
 * 新方式（capacity あり）: 持ち点だけを送る。着順は全員そろった時点で持ち点の高い順に自動で付ける（rank は送られても無視）。
 *   同点があれば卓は tiebreak になり、同点の人だけが「同点の人の中での着順」を選ぶ（{ tieRank, tiebreakRound }）。
 *   選んだ着順が重なったら、その人たちだけ次の回で選び直す。4人の合計が100,000点でなければ確定しない。
 * 旧方式: 今までどおり点数＋順位を送り、同卓の全員が揃い整合すれば確定。
 * 新方式は上位advanceCount人が次ラウンドの札の席へ進出。旧方式は1着のみ進出。
 * - 本番/実イベント: 各自が自分の結果のみ入力。全員揃うまで status=reporting。
 * - デモ（非本番＋demoDummy）: 同卓ダミーを自動補完して即成立。全ダミー卓は auto で自動確定。
 * 並行申告の取りこぼしを防ぐため transaction 内で更新する。
 *
 * 半荘が複数の卓（match.hanchanCount が2以上。新方式だけ）: points の代わりに hanchanPoints（半荘ごとの最終持ち点。回数ぶん）を送る。
 *   全員そろったら半荘ごとに合計100,000点を確かめ、持ち点の合計 → 連対数 の順で着順を付ける（src/lib/gameCs/mahjongHanchan.ts）。
 *
 * body: { csEventId, matchId, points?, hanchanPoints?, rank?（旧方式だけ）, tieRank?, tiebreakRound?, expectedStatus?, auto? }
 */

// 順位→持ち点の標準配分（人数別）。4人卓は合計100,000点。
const STD: Record<number, number[]> = {
  1: [40000],
  2: [40000, 30000],
  3: [40000, 30000, 20000],
  4: [40000, 30000, 20000, 10000],
};
const std = (n: number, rank: number) => (STD[n] ?? STD[4])[rank - 1] ?? 0;

/**
 * 新方式の自己申告を卓に入れる（判定はこのあと evaluateMahjongMatch）。拒否するときだけ応答を返す。
 * - 着順を選んでいる間（tiebreak）: 同点の人が、同点の人の中での着順を選ぶ。回番号が今の回と違えば古い画面からの送信
 *   （ポーカー・ダーツの追加勝負と同じ考え方）。持ち点だけの送信もここで 409 になる。
 * - それ以外: 持ち点だけ。着順は全員そろった時点で持ち点から付ける（送られた rank は使わない）。
 * - 来なかった人（持ち点の無い欠席者）が遅れて来て申告: 卓が着順選びの途中でも持ち点として入れ、欠席を外す（着順選びは最初から）。
 * - 着順を選ばずに欠席にされた人（持ち点のある欠席者）: 持ち点は書き直させない。着順を選べば欠席が外れる。
 */
function applyManualReport(
  match: MahjongCsMatch, userId: string, body: { points?: unknown; hanchanPoints?: unknown; tieRank?: unknown; tiebreakRound?: unknown } | null, isDemo: boolean,
): { status: 400 | 409; error: string } | null {
  const me = match.players.find((p) => p.lineUserId === userId);
  // 着順選びの途中の、持ち点のある欠席者は、欠席を外したうえで着順を選ぶ人として扱う
  const pickBack = match.status === "tiebreak" && me?.absent === true && me.points != null;
  const absent = me?.absent === true && !pickBack;
  if (match.status === "tiebreak" && !absent) {
    const back = pickBack ? match.players.map((p) => (p === me ? present(p) : p)) : match.players;
    const pre = evaluateMahjongMatch(back);
    const level = pre.tiebreakLevel[userId];
    if (!level) return { status: 409, error: "着順を選ぶ対象ではありません" };
    if (body?.tiebreakRound !== level) return { status: 409, error: "画面が古くなっています。更新してください" };
    const tieRank = body?.tieRank;
    if (typeof tieRank !== "number" || !tieRankOptions(pre, userId).includes(tieRank)) return { status: 400, error: "着順が不正です" };
    match.players = withTiebreak(back, userId, level, tieRank);
    return null;
  }
  const count = hanchanCountOf(match);
  if (count > 1) {
    // 半荘が複数の卓: 半荘ごとの持ち点を回数ぶん。1つの数だけの送信（古い画面）もここで弾く
    const list = parseHanchanPoints(body?.hanchanPoints, count);
    if (!list) return { status: 400, error: `この試合は半荘${count}回です。半荘ごとの持ち点を${count}つ、100点単位の整数で入力してください（欄が1つしか出ないときは画面を更新してください）` };
    // 欠席から復帰した人がいれば、半荘ごとの着順（連対数）が全員ぶん変わるので、着順選びは全員やり直す
    match.players = match.players.map((p) => (p.lineUserId === userId ? { ...withPoints(p, sumOf(list)), hanchanPoints: list } : absent ? dropTiebreak(p) : p));
    return null;
  }
  if (body?.hanchanPoints !== undefined) return { status: 400, error: "この試合は半荘1回です。画面を更新してください" };
  const points = Number(body?.points);
  if (!Number.isInteger(points) || points % 100 !== 0 || points < -200000 || points > 200000) {
    return { status: 400, error: "点数は100点単位の整数で入力してください" };
  }
  // 書き直したら、その人が前に選んだ着順は残さない。欠席から復帰した人がいれば、着順選びは全員やり直す
  match.players = absent ? rejoin(match.players, userId, points) : match.players.map((p) => (p.lineUserId === userId ? withPoints(p, points) : p));
  if (isDemo && match.players.length === 4) {
    // DEV-ONLY デモ補完: 自分の申告値はそのまま、同卓のダミーへ残りを重ならないよう配る（合計100,000）。
    // 3人の値は d を変えると全部動く。自分の値と重なる d は高々3つなので、5通り試せば必ず見つかる（必ず終わる）
    const rest = MAHJONG_TABLE_TOTAL - points;
    const base = Math.floor(rest / 300) * 100;
    for (let d = 1000; d <= 1400; d += 100) {
      const others = [base + 2 * d, base + d, rest - 2 * base - 3 * d];
      if (others.includes(points)) continue;
      let i = 0;
      match.players = match.players.map((p) => (p.lineUserId === userId ? p : { ...p, points: others[i++] }));
      break;
    }
  }
  return null;
}

export async function PATCH(req: NextRequest) {
  try {
    const userId = await requireGameUser(req);
    if (!userId) {
      return NextResponse.json({ error: "認証が必要です" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const csEventId: unknown = body?.csEventId;
    const matchId: unknown = body?.matchId;
    // csEventId は doc パス。厳格に検証（インジェクション対策）。
    if (typeof csEventId !== "string" || !/^[A-Za-z0-9_-]+$/.test(csEventId)) {
      return NextResponse.json({ error: "csEventId が不正です" }, { status: 400 });
    }
    if (typeof matchId !== "string" || !matchId) {
      return NextResponse.json({ error: "matchId は必須です" }, { status: 400 });
    }
    const auto = body?.auto === true;
    // 新方式だけ: { action: "absent", targetUserId | targetIndex, absent } で同卓の人が来ない人を欠席にできる
    const absentAction = body?.action === "absent";
    // 新方式だけ: 欠席で確定した卓のやり直し＝申請（持ち点を添える）と、同卓の人の承認（src/lib/gameCs/absent.ts の applyRedo）
    const redoAction = isRedoAction(body?.action) ? body.action : null;
    let absentTarget: string | undefined;
    let selfReturn = false;
    let redoRequest: MahjongCsMatch["redoRequest"];

    const db = getDb();
    const ref = db.collection("mahjongCsEvents").doc(csEventId);
    const now = new Date().toISOString();

    const result = await db.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      if (!doc.exists) return { status: 404 as const, error: "CSが見つかりません" };
      const event = doc.data() as MahjongCsEvent & { demoDummy?: boolean };
      if (isManualCs(event) && event.status !== "running" && event.status !== "finished") {
        return { status: 409 as const, error: "対戦はまだ始まっていません" };
      }
      const isDemo = !!event.demoDummy && !isProduction();

      let rounds = structuredClone(event.rounds ?? []);
      let roundIdx = -1;
      let matchIdx = -1;
      for (let i = 0; i < rounds.length; i++) {
        const mi = rounds[i].matches.findIndex((m) => m.matchId === matchId);
        if (mi >= 0) {
          roundIdx = i;
          matchIdx = mi;
          break;
        }
      }
      if (roundIdx < 0) return { status: 404 as const, error: "対象の試合が見つかりません" };
      const round = rounds[roundIdx];
      const match = round.matches[matchIdx];
      if (isManualCs(event)) {
        if (match.players.length < 4) return { status: 409 as const, error: "この卓はまだ全員そろっていません" };
      }
      absentTarget = absentAction ? absentTargetId(match.players, body) : undefined;
      // 新方式だけ: 確定済み・終了済みの卓に触れるのは、欠席のやり直しの申請と承認だけ（終了した大会の決勝でも）
      const redo = isManualCs(event) ? redoAction : null;
      if (redoAction && !redo) return { status: 409 as const, error: "旧形式のCSでは申請できません" };
      if (isManualCs(event) && event.status === "finished" && !redo) return { status: 409 as const, error: "この大会は終了しています" };
      if (match.status === "completed" && !redo) return { status: 400 as const, error: "この試合は確定済みです" };
      // 前の卓の「来ていた」申請が承認待ちの間は、申告を受け付けない（先に結果が入ると申請を承認できなくなる）
      if (isManualCs(event) && !redo && !absentAction && waitingUpstreamRedo(event, rounds, match)) {
        return { status: 409 as const, error: WAITING_UPSTREAM_REDO };
      }

      const n = match.players.length;
      const iAmIn = match.players.some((p) => p.lineUserId === userId);
      const manual = isManualCs(event);
      // 画面で見ていた卓の状態。送られたときだけ照合する（持ち点のシートを開いている間に着順の選択へ変わった等）
      const expectedStatus: unknown = body?.expectedStatus;
      if (manual && (expectedStatus === "reporting" || expectedStatus === "tiebreak" || expectedStatus === "completed")
        && match.status !== expectedStatus) {
        return { status: 409 as const, error: "卓の状態が変わりました。画面を更新してください" };
      }

      if (redo) {
        const points = Number(body?.points);
        if (body?.points !== undefined && (!Number.isInteger(points) || points % 100 !== 0 || points < -200000 || points > 200000)) {
          return { status: 400 as const, error: "点数は100点単位の整数で入力してください" };
        }
        const out = applyRedo(event, rounds, match, userId, redo, body?.points !== undefined ? { points } : {}, body?.requestedAt, now,
          { rules: MAHJONG_CS_RULES, isFinal: roundIdx === rounds.length - 1, advance: match.advanceCount ?? round.advanceCount, splits: match.advanceCuts });
        if (out.status !== 200) return out;
        redoRequest = out.request;
        if (!out.approved) {
          // 申請・取り下げ・却下: 申請を書くだけ。卓・勝ち上がり・優勝は動かさない
          tx.update(ref, { rounds, updatedAt: now });
          return { status: 200 as const, completed: match.status === "completed", waiting: false, mismatch: false, error: undefined,
            matchStatus: match.status, eventStatus: event.status };
        }
        // 承認: 申請者の欠席を外して持ち点を入れる。持ち点のある人（着順を選ばずに欠席にされた）は持ち点をそのままに着順選びへ戻す
        // 半荘が複数の卓の申請は値を持たない（applyRedo）。欠席だけ外れて申告待ちに戻り、本人が半荘ごとの持ち点を入れる
        match.players = withRedoValue(match.players, out.request);
        // 管理者が合計だけ入れた卓（半荘ごとの値が無い）: そのままでは戻った人が申告しても確定しないので、合計だけの人も申告待ちに戻す
        if (hanchanCountOf(match) > 1) {
          match.players = match.players.map((p) => (p.points != null && !p.hanchanPoints ? { ...dropTiebreak(p), points: null, rank: null } : p));
        }
      } else if (auto) {
        // DEV-ONLY: デモの全ダミー卓を自動確定（並び順に順位・標準点）。
        if (!isDemo) return { status: 403 as const, error: "この操作はデモCSでのみ利用できます" };
        match.players = match.players.map((p, i) => ({ ...p, rank: i + 1, points: std(n, i + 1) }));
      } else if (manual) {
        if (!iAmIn) return { status: 403 as const, error: "自分が参加していない卓は申告できません" };
        if (absentAction) {
          // 来ない人を欠席にする／取り消す（押す人は申告済みであること）。このあとの判定は申告と同じ
          const pre = evaluateMahjongMatch(match.players);
          const marked = markAbsent(match.players, userId, absentTarget, body.absent !== false,
            reportedIn(pre), true, match.status === "tiebreak", { returnedIds: match.returnedIds, redoApproved: match.redoApproved, sameGroup: sameTieGroup(pre) });
          if (!marked.ok) return { status: marked.status, error: marked.error };
          match.players = marked.players;
        } else {
          selfReturn = match.players.some((p) => p.lineUserId === userId && p.absent);
          const rejected = applyManualReport(match, userId, body, isDemo);
          if (rejected) return rejected;
          // 欠席から申告で戻った人は、この卓でほかの人を欠席にできない
          if (selfReturn) match.returnedIds = [...(match.returnedIds ?? []), userId];
        }
      } else {
        // 旧方式の自己申告: 自分の点数＋順位のみ。同卓者であること必須（他人の結果は操作不可）。
        if (!iAmIn) return { status: 403 as const, error: "自分が参加していない卓は申告できません" };
        const points = Number(body?.points);
        const rank = Number(body?.rank);
        if (!Number.isInteger(points) || points % 100 !== 0 || points < -200000 || points > 200000) {
          return { status: 400 as const, error: "点数は100点単位の整数で入力してください" };
        }
        if (!Array.from({ length: n }, (_, i) => i + 1).includes(rank)) {
          return { status: 400 as const, error: "順位が不正です" };
        }

        if (isDemo) {
          // デモ補完: 申告した順位・点数に「整合する」点数を全員へ割り当てる。
          // 順位は降順（上位ほど高得点）、4人卓は合計100,000。自分の点数は申告値のまま。
          const otherRanks = Array.from({ length: n }, (_, i) => i + 1).filter((r) => r !== rank);
          const otherIds = match.players.filter((p) => p.lineUserId !== userId).map((p) => p.lineUserId);
          const pts: Record<number, number> = { [rank]: points };
          if (n === 4) {
            // 順位差1あたりの点差 d。d>0 なら降順で整合（1着は25,000超で成立）。
            const d = (50000 - 2 * points) / (2 * rank - 5);
            for (const r of otherRanks) pts[r] = Math.round((points + (rank - r) * d) / 100) * 100;
            const diff = [1, 2, 3, 4].reduce((s, r) => s + pts[r], 0) - MAHJONG_TABLE_TOTAL;
            pts[otherRanks[otherRanks.length - 1]] -= diff; // 最下位の他者で合計を吸収
          } else {
            for (const r of otherRanks) pts[r] = points + (rank - r) * 10000;
          }
          const rankOf = new Map<string, number>([[userId, rank]]);
          otherIds.forEach((id, i) => rankOf.set(id, otherRanks[i]));
          match.players = match.players.map((p) => {
            const r = rankOf.get(p.lineUserId) ?? p.rank ?? 1;
            return { ...p, rank: r, points: p.lineUserId === userId ? points : pts[r] };
          });
        } else {
          // 本番/実イベント: 自分の結果だけ反映（確定前なら再申告可）。
          match.players = match.players.map((p) =>
            p.lineUserId === userId ? { ...p, points, rank } : p
          );
        }
      }

      // 完了判定: 全員申告済み＆整合なら確定。未入力なら待機、合計不一致は保存して再入力を促す。
      let allReported: boolean;
      let v: { ok: boolean; error?: string };
      if (manual) {
        // 新方式: 着順を持ち点から付ける。同点は tiebreak（同点の人が着順を選ぶ）
        const ev = evaluateMahjongMatch(match.players);
        match.players = ev.players;
        match.status = ev.status;
        allReported = match.players.every((p) => p.points !== null);
        v = { ok: ev.status === "completed", ...(ev.total !== undefined ? { error: mahjongTotalMessage(ev.total, ev.hanchan) } : {}) };
      } else {
        allReported = match.players.every((p) => p.points !== null && p.rank !== null);
        v = allReported ? validateCsMatch(match.players) : { ok: false, error: undefined as string | undefined };
        match.status = v.ok ? "completed" : "reporting";
      }

      let championId = event.championId;
      let status = event.status;
      if (isManualCs(event)) {
        if (v.ok) {
          const completed = afterMatchCompleted(event, rounds, matchId);
          rounds = completed.rounds;
          status = completed.status;
          if (status === "finished") championId = completed.championId;
        } else if (event.status === "finished") {
          // 終了していた大会の決勝が未確定に戻った: 進行中に戻し、優勝を消す
          status = "running";
          championId = undefined;
        }
      } else if (v.ok && isRoundComplete(round) && roundIdx === rounds.length - 1) {
        if (round.type === "final") {
          const winner = round.matches.flatMap((m) => m.players).find((p) => p.rank === 1);
          championId = winner?.lineUserId;
          status = "finished";
        } else {
          const next = advanceCsRound(round);
          if (next) rounds.push(next);
        }
      }

      tx.update(ref, {
        rounds, status,
        ...(!isManualCs(event) || status === "finished" || event.status === "finished" ? { championId: championId ?? null } : {}),
        updatedAt: now,
      });
      return {
        status: 200 as const,
        completed: v.ok,
        waiting: !allReported,
        // 同点で着順を選んでいる間（tiebreak）は不一致ではない
        mismatch: allReported && !v.ok && match.status !== "tiebreak",
        error: allReported && !v.ok ? v.error : undefined,
        matchStatus: match.status,
        eventStatus: status,
      };
    });

    if (result.status !== 200) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    if (absentAction && absentTarget) {
      await writeAbsentAudit(MAHJONG_CS_RULES, userId, csEventId, matchId, absentTarget, body.absent !== false);
    }
    // 欠席にされた本人が申告して欠席を外した（確定済みの結果を覆すこともある）ので、本人の操作として残す
    if (selfReturn) await writeAbsentAudit(MAHJONG_CS_RULES, userId, csEventId, matchId, userId, false);
    if (redoAction && redoRequest) await writeRedoAudit(MAHJONG_CS_RULES, userId, csEventId, matchId, redoAction, redoRequest);
    return NextResponse.json({
      success: true,
      completed: result.completed,
      waiting: result.waiting,
      mismatch: result.mismatch,
      error: result.error,
      matchStatus: result.matchStatus,
      // 応答に同卓者の lineUserId（championId）は出さない。画面は使っていない
      status: result.eventStatus,
    });
  } catch (error) {
    console.error("[mahjong/cs/match] PATCH error:", error);
    return NextResponse.json({ error: "結果の反映に失敗しました" }, { status: 500 });
  }
}

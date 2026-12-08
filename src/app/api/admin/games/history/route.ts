import { NextRequest, NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/adminAuth";
import { isValidDartsDate, isValidDocId } from "@/lib/dartsEntryValidation";
import { editHistoryDay, getHistoryDay, isHistoryGame, listFinishedDays } from "@/lib/adminGameHistory";

export const dynamic = "force-dynamic";

/**
 * 管理画面「履歴」タブ（ダーツ・ビリヤード・ポーカー）。処理の本体は src/lib/adminGameHistory.ts。
 * GET   ?gameCategory=&seasonId=             → 終了した開催日の一覧
 * GET   ?gameCategory=&seasonId=&eventDate=  → その日の対戦の記録と人ごとの合計
 * PATCH { gameCategory, seasonId, eventDate, edit } → 1試合を直し、その日の全員の scores を計算し直す
 * 過去のシーズンも直せるよう、アクティブシーズンではなく渡された seasonId を使う。
 */
export async function GET(req: NextRequest) {
  if (!(await checkAdminAuth(req))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const gameCategory = req.nextUrl.searchParams.get("gameCategory");
  const seasonId = req.nextUrl.searchParams.get("seasonId");
  const eventDate = req.nextUrl.searchParams.get("eventDate");
  if (!isHistoryGame(gameCategory) || !isValidDocId(seasonId)) {
    return NextResponse.json({ error: "gameCategory か seasonId が不正です" }, { status: 400 });
  }
  try {
    if (eventDate === null) {
      return NextResponse.json({ days: await listFinishedDays(gameCategory, seasonId) });
    }
    if (!isValidDartsDate(eventDate)) return NextResponse.json({ error: "eventDate が不正です" }, { status: 400 });
    const day = await getHistoryDay(gameCategory, seasonId, eventDate);
    if (!day) return NextResponse.json({ error: "終了した開催日の記録がありません" }, { status: 404 });
    return NextResponse.json({ day });
  } catch (error) {
    console.error("[admin/games/history] GET error:", error);
    return NextResponse.json({ error: "取得に失敗しました" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const admin = await checkAdminAuth(req);
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const gameCategory: unknown = body?.gameCategory;
  const seasonId: unknown = body?.seasonId;
  const eventDate: unknown = body?.eventDate;
  if (!isHistoryGame(gameCategory) || !isValidDocId(seasonId)) {
    return NextResponse.json({ error: "gameCategory か seasonId が不正です" }, { status: 400 });
  }
  if (!isValidDartsDate(eventDate)) return NextResponse.json({ error: "eventDate が不正です" }, { status: 400 });

  try {
    const result = await editHistoryDay({ game: gameCategory, seasonId, eventDate, edit: body?.edit, admin });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ success: true, changed: result.changed });
  } catch (error) {
    console.error("[admin/games/history] PATCH error:", error);
    return NextResponse.json({ error: "保存に失敗しました" }, { status: 500 });
  }
}

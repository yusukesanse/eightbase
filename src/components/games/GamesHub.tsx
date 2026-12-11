"use client";

import { GAME_CATEGORIES, type ScoreboardGameId } from "@/types";
import { useGameCategoryTab } from "@/hooks/useSessionTab";
import { MahjongLeagueView } from "@/components/mahjong/MahjongLeagueView";
import { DartsLeagueView } from "@/components/darts/DartsLeagueView";
import { BilliardsLeagueView } from "@/components/billiards/BilliardsLeagueView";
import { PokerLeagueView } from "@/components/poker/PokerLeagueView";
import { SegmentedTabs } from "@/components/ui/eb";

/**
 * ゲームハブ（麻雀/ダーツ/ビリヤード/ポーカーのリーグ・参加・当日・ルール）。
 * 以前は Info の「ゲーム」タブだったが、E-1 でボトムバーの独立導線 `/games` に移設した。
 * 参加費 Square 決済の戻り（?mjpay= / ?dartspay= / ?billiardspay= / ?pokerpay=）では、
 * 対象のゲームを初期選択して該当 LeagueView をマウントし、決済確定を確実に走らせる。
 */


export function GamesHub() {
  // 選んだ種目は sessionStorage に覚える（再読み込みで戻す）。決済戻りのときは決済した種目が優先。
  // 読み込みが済むまで種目の画面は出さない（既定の麻雀を一瞬出すと、通算順位などの取得が無駄に走る）。
  const [gameCategory, setGameCategory, ready] = useGameCategoryTab();

  // 麻雀以外の読み取り専用ランキング（専用ビューを持たない種目のフォールバック＝現状ポーカー以外は全て専用ビュー）。



  return (
    <div>
      {/* 種目タブ（新デザイン: 背景なし・選択タブだけ白＋影・高さ48） */}
      <SegmentedTabs
        className="mb-4"
        size="lg"
        items={GAME_CATEGORIES.map((cat) => ({ id: cat.id, label: cat.label }))}
        value={gameCategory}
        onChange={(id) => setGameCategory(id as ScoreboardGameId)}
      />

      {!ready ? null : gameCategory === "mahjong" ? (
        <MahjongLeagueView />
      ) : gameCategory === "darts" ? (
        <DartsLeagueView />
      ) : gameCategory === "billiards" ? (
        <BilliardsLeagueView />
      ) : (
        <PokerLeagueView />
      )}
    </div>
  );
}

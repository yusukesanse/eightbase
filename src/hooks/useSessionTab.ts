"use client";

import { useCallback, useEffect, useState } from "react";
import { findPaymentReturn } from "@/lib/gamePaymentReturn";
import { GAME_CATEGORIES, type ScoreboardGameId } from "@/types";

/**
 * 選んでいたタブを sessionStorage に覚え、再読み込みで戻す。
 *
 * - 最初の描画（サーバーと hydration）は必ず `fallback`・`ready=false`。読み込みは effect で行うので表示がずれない。
 *   `ready` になるまでタブの中身を出さないこと（既定のタブを一瞬出すと、その取得が無駄に走る）。
 * - `override` が値を返したら、覚えた値より優先する（参加費の決済戻り用）。
 * - 覚えた値が `allowed` に無ければ `fallback`。sessionStorage が使えなくても動く。
 * - キーは `swr:` で始めること（ログイン・ログアウト・ユーザー切替の clearAllCache で消える）。
 */
export function useSessionTab<T extends string>(
  key: string, allowed: readonly T[], fallback: T, override?: () => T | null,
): [T, (value: T) => void, boolean] {
  const [value, setValue] = useState<T>(fallback);
  const [ready, setReady] = useState(false);
  const select = useCallback((next: T) => {
    setValue(next);
    try { sessionStorage.setItem(key, next); } catch { /* 覚えられなくても画面は動く */ }
  }, [key]);
  useEffect(() => {
    const forced = override?.() ?? null;
    if (forced) select(forced);
    else {
      let stored: string | null = null;
      try { stored = sessionStorage.getItem(key); } catch { /* 既定値のまま */ }
      if (stored !== null && (allowed as readonly string[]).includes(stored)) setValue(stored as T);
    }
    setReady(true);
    // 初回マウント時のみ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [value, select, ready];
}

const GAME_IDS: readonly ScoreboardGameId[] = GAME_CATEGORIES.map((c) => c.id);
const paymentReturnGame = () => findPaymentReturn(window.location.search)?.game ?? null;

/** ゲーム画面の種目。決済戻りのときは決済した種目を優先する。 */
export function useGameCategoryTab() {
  return useSessionTab<ScoreboardGameId>("swr:ui:games:game", GAME_IDS, "mahjong", paymentReturnGame);
}

const subTabKey = (game: ScoreboardGameId) => `swr:ui:games:tab:${game}`;

/**
 * 種目の下タブを外から指定する（ゲーム画面の「今日はCS → 開く」）。
 * 表示中の種目の画面は最初に1回しか読まないので、呼んだ側で画面を作り直すこと（GamesHub は key を変える）。
 * 戻り値: 覚えていたタブが変わったか。
 */
export function rememberGameSubTab(game: ScoreboardGameId, tab: string): boolean {
  try {
    // もうそのタブを覚えているなら何も変わらない（呼んだ側は画面を作り直さなくてよい）
    if (sessionStorage.getItem(subTabKey(game)) === tab) return false;
    sessionStorage.setItem(subTabKey(game), tab);
  } catch { /* 覚えられなければ、その種目の今のタブのまま */ }
  return true;
}

/** 種目ごとの下タブ。その種目の決済戻りのときは、決済を確定する「参加」タブを優先する。 */
export function useGameSubTab<T extends string>(game: ScoreboardGameId, tabs: readonly T[]) {
  return useSessionTab<T>(subTabKey(game), tabs, tabs[0],
    () => (paymentReturnGame() === game && (tabs as readonly string[]).includes("join") ? "join" as T : null));
}

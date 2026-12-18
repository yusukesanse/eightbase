"use client";

import { createContext, useContext, useState } from "react";
import { Avatar } from "@/components/ui/LineContact";
import { BottomSheet } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/eb";
import type { GameCsRules } from "@/lib/gameCsRules";
import { mahjongTotalMessage } from "@/lib/gameCsMatch";
import { playerSub, type MatchOps } from "./matchOps";
import type { PubCsMatch, PubCsPlayer } from "./types";

/**
 * 卓の部品（選手の行・案内と操作・欠席の確認）。今の卓カードと新しい画面で同じものを使う。
 * 操作や案内を足すときはここに足す（画面ごとに書き分けない）。
 */

export const MEDAL: Record<number, string> = { 1: "#d8a526", 2: "#b9c0c6", 3: "#c97b3c" };
export const GREEN_TINT = "rgba(35,147,94,.12)";
export const GOLD_TINT = "rgba(216,165,38,.12)";
export const fmtPoints = (n: number) => n.toLocaleString("en-US");
/** ダーツの3ゲームの卓の同点: 上になる人を選ぶボタンの文言（決勝は順位、ほかは勝ち上がり） */
export const DARTS_PICK_LABEL = (final: boolean) => (final ? "順位が上の人を選ぶ" : "勝ち上がる人を選ぶ");
/** ダーツの3ゲームの卓では「追加スロー」をしないので、同点の呼び名を替える */
export const tiebreakLabelOf = (match: { threeGames?: boolean }, rules: { tiebreakLabel: string }) => (match.threeGames ? "選んで決定" : rules.tiebreakLabel);

/**
 * 画面に出す文の言い換え。既定は今の画面の文言のまま（1文字も変えない）。
 * 新しい画面だけ MahjongCsView が toMatchWords を渡し、「卓」を「試合」と呼ぶ。サーバーが返すエラー文は対象外。
 */
export const CsWordsContext = createContext<(text: string) => string>((text) => text);
export const toMatchWords = (text: string) =>
  text.replace(/卓の全員/g, "この試合の全員").replace(/この卓/g, "この試合").replace(/同卓の人/g, "同じ試合の人").replace(/前の卓/g, "前の試合").replace(/次の卓/g, "次の試合");

/** 選手の行: [着順] [アバター] [名前＋補足] [点数]。確定した卓だけ着順と点数を出す。roomy＝新しい画面の大きい行。 */
export function PlayerRow({ p, tiebreakLabel = "", done, advanced, final, winner = false, third = false, toThird = false, action, fold = false, roomy = false }: {
  p: PubCsPlayer; tiebreakLabel?: string; done: boolean; advanced: boolean; final: boolean; winner?: boolean; third?: boolean; toThird?: boolean;
  /** 欠席にする／取り消す（同卓の人だけに出す） */
  action?: { label: string; ariaLabel: string; disabled?: boolean; onClick: () => void };
  /** 新しい画面: 操作を行に並べず、行を押すとその下に開く（人を選ぶ → 操作。申告が遅いだけの人を押し間違えない）。false は今までどおり行の右に出す */
  fold?: boolean;
  roomy?: boolean;
}) {
  const { sub, reported } = playerSub(p, { tiebreakLabel, done, advanced, final, winner, third, toThird });
  const small = roomy ? "text-[13px]" : "text-[11px]";
  const [open, setOpen] = useState(false);
  const background = advanced ? GREEN_TINT : p.isMe ? GOLD_TINT : roomy ? "#fff" : "transparent";
  const body = (
    <>
      {/* 新しい画面の勝敗の種目（ビリヤード）は着順の数字を出さない（3位決定戦で「1 … 3位」と並ぶと順位に見える。右の 勝／敗 で伝える） */}
      {done && !(roomy && winner) && (
        <span
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[13px] font-bold tabular-nums"
          style={advanced ? { background: "var(--eb-green)", color: "#fff" } : { background: "var(--eb-tint)", color: "var(--eb-ink)" }}
        >
          {p.rank ?? "—"}
        </span>
      )}
      <Avatar src={p.pictureUrl} name={p.displayName} size={roomy ? 40 : 36} />
      <div className="min-w-0 flex-1">
        {/* 新しい画面（roomy）は、狭い幅で名前が削れないよう「あなた」「シード」を次の行へ送る */}
        <div className={roomy ? "flex flex-wrap items-center gap-x-1.5" : "flex items-center gap-1.5"}>
          <span className={`max-w-full truncate font-bold text-[color:var(--eb-ink)] ${roomy ? "text-[16px]" : "text-[15px]"}`}>{p.displayName}</span>
          {p.isMe && <span className={`shrink-0 font-bold text-[color:var(--eb-gold-text)] ${small}`}>あなた</span>}
          {p.seed && <span className={`shrink-0 font-bold text-[color:var(--eb-ink-muted)] ${small}`}>シード</span>}
        </div>
        {sub && (
          <div className={`${roomy ? "text-[13px]" : "text-[12px]"} ${!done && reported ? "text-[color:var(--eb-green-text)]" : "text-[color:var(--eb-ink-muted)]"}`}>{sub}</div>
        )}
      </div>
      {action && !fold && (
        <button type="button" aria-label={action.ariaLabel} onClick={action.onClick} disabled={action.disabled}
          className={`h-11 shrink-0 rounded-xl px-2 font-bold text-[color:var(--eb-ink-muted)] underline disabled:opacity-40 ${roomy ? "text-[15px]" : "text-[14px]"}`}>
          {action.label}
        </button>
      )}
      {done && (
        <span className={`shrink-0 font-bold tabular-nums text-[color:var(--eb-ink)] ${roomy ? "text-[17px]" : "text-[15px]"}`}>
          {winner ? (p.rank == null ? "—" : p.rank === 1 ? "勝" : "敗") : p.points != null ? fmtPoints(p.points) : "—"}
          {p.tiebreakValues && (
            <span className={`block text-right font-bold text-[color:var(--eb-ink-muted)] ${small}`}>
              {tiebreakLabel} {p.tiebreakValues.map(fmtPoints).join(" / ")}
            </span>
          )}
        </span>
      )}
    </>
  );
  // 操作のある行だけ押せる（ボタンの中にボタンは入れられないので、行のボタンと、その下に開く操作に分ける）
  if (action && fold) {
    return (
      <div data-cs-row data-advanced={advanced ? "true" : "false"} className="rounded-2xl border border-[color:var(--eb-line)] px-3 py-2" style={{ background }}>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-[44px] w-full items-center gap-3 text-left">
          {body}
          <span aria-hidden="true" className="shrink-0 text-[14px] text-[color:var(--eb-ink-muted)]">{open ? "▲" : "▼"}</span>
        </button>
        {open && (
          <button type="button" aria-label={action.ariaLabel} onClick={() => { action.onClick(); setOpen(false); }} disabled={action.disabled}
            className="mt-2 h-11 w-full rounded-xl border-2 border-[color:var(--eb-coral)] bg-white text-[15px] font-bold text-[color:var(--eb-coral-text)] disabled:opacity-40">
            {action.label}
          </button>
        )}
      </div>
    );
  }
  return (
    <div
      data-cs-row
      data-advanced={advanced ? "true" : "false"}
      className={roomy
        ? "flex min-h-[60px] items-center gap-3 rounded-2xl border border-[color:var(--eb-line)] px-3 py-2"
        : "flex h-12 items-center gap-3 rounded-xl px-2"}
      style={{ background }}
    >
      {body}
    </div>
  );
}

/** 同卓の人の行に出す「欠席にする／取り消す」。index は match.players の元の並び位置（並べ替えた後の位置を渡さない）。 */
export function absentRowAction(ops: MatchOps, p: PubCsPlayer, index: number, busy: boolean,
  onClear: (index: number) => void, onAsk: (index: number) => void) {
  const kind = ops.absentAction(p);
  if (kind === "clear") return { label: "取り消す", ariaLabel: `${p.displayName}の欠席を取り消す`, disabled: busy, onClick: () => onClear(index) };
  if (kind === "mark") return { label: "欠席にする", ariaLabel: `${p.displayName}を欠席にする`, disabled: busy, onClick: () => onAsk(index) };
  return undefined;
}

/** 「欠席にする」の確認。target は match.players の元の並びから引いた相手。 */
export function AbsentConfirmSheet({ target, busy, onClose, onConfirm }: {
  target: PubCsPlayer | undefined; busy: boolean; onClose: () => void; onConfirm: () => void | Promise<void>;
}) {
  const w = useContext(CsWordsContext);
  if (!target) return null;
  return (
    <BottomSheet open title="欠席にする" onClose={onClose}>
      <p className="text-[17px] font-bold text-[color:var(--eb-ink)]">{w(`${target.displayName}さんを欠席にします。欠席の人はこの卓で最下位になります`)}</p>
      <div className="mt-6 flex gap-2">
        <Button variant="secondary" onClick={onClose}>戻る</Button>
        <Button variant="danger" disabled={busy} onClick={async () => { await onConfirm(); onClose(); }}>欠席にする</Button>
      </div>
    </BottomSheet>
  );
}

/**
 * 卓の案内と操作（欠席になっている本人への案内・「来ていた」申請・承認待ち・合計が合わない・着順の重なり・申告のボタン・デモの自動入力）。
 * reportLabel: まだ申告していない人のボタンの文言（新しい画面は「チップを入れる」「点数を入れる」「勝った人を選ぶ」）。省略＝今の画面の文言。
 */
export function MatchActions({ ops, match, rules, mine = false, hideReport = false, demo, busy = false, reportLabel, gold = false, mainClass, onInput, onRedoRequest }: {
  ops: MatchOps;
  match: PubCsMatch;
  rules: GameCsRules;
  /** 「あなたの卓」として出している（デモの自動入力は出さない） */
  mine?: boolean;
  hideReport?: boolean;
  demo: boolean;
  busy?: boolean;
  reportLabel?: string;
  /** 決勝の画面: 申告のボタンを金にする */
  gold?: boolean;
  /** 主ボタン（申告）に足す見た目。既定は今のまま（遊び心のある見た目の種目だけ渡す） */
  mainClass?: string;
  onInput: () => void;
  /** 値を添えない「来ていた」申請（追加勝負の値を出さずに欠席にされた人） */
  onRedoRequest?: () => void | Promise<void>;
}) {
  const [redoAsk, setRedoAsk] = useState(false);
  const w = useContext(CsWordsContext);
  const main = mainClass ? `mt-3 ${mainClass}` : "mt-3";
  const { done, pendingSeats, waitingRedo, canReport, iAmIn, tiebreak, winner, redo, absentPick, meAbsent, redoNoValue, pickRank, disputed } = ops;
  return (
    <>
      {meAbsent && (
        <>
          <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-coral-text)]">
            {redo ? w("あなたは欠席になっています。来ていた場合は申請してください。同卓の人が承認すると結果を決め直します")
              : "あなたは欠席になっています。結果を申告すると欠席が外れます"}
          </p>
          <Button variant="primary" className={main} disabled={busy} onClick={redoNoValue ? () => setRedoAsk(true) : onInput}>
            {redo ? "来ていたことを申請する" : winner ? "勝敗を申告" : "結果を申告"}
          </Button>
        </>
      )}
      {absentPick && !hideReport && canReport && (
        <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-coral-text)]">
          あなたは欠席になっています。{pickRank ? "着順を選ぶ" : `${rules.tiebreakLabel}を申告する`}と欠席が外れます
        </p>
      )}
      {redoAsk && (
        <BottomSheet open title="来ていたことを申請する" onClose={() => setRedoAsk(false)}>
          <p className="text-[17px] font-bold text-[color:var(--eb-ink)]">{w("同卓の人が承認すると、")}{ops.me?.points == null ? "欠席が外れます。そのあと、半荘ごとの持ち点を申告してください" : `${pickRank ? "着順選び" : rules.tiebreakLabel}からやり直します`}</p>
          <div className="mt-6 flex gap-2">
            <Button variant="secondary" onClick={() => setRedoAsk(false)}>戻る</Button>
            <Button variant="primary" disabled={busy} onClick={async () => { await onRedoRequest?.(); setRedoAsk(false); }}>申請する</Button>
          </div>
        </BottomSheet>
      )}
      {/* 席がまだ埋まっていない卓は、席待ちの案内（「〜を待っています」）を優先する */}
      {waitingRedo && iAmIn && !hideReport && pendingSeats.length === 0 && (
        <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-ink-muted)]">{w("前の卓で「来ていた」の申請を確認中です。確認が終わるまでお待ちください。")}</p>
      )}
      {/* 麻雀（新方式）: 確定を止めている理由は、対象でない人にも見せる */}
      {!done && match.totalMismatch != null && (
        <p role="alert" className="mt-3 text-[15px] font-bold text-[color:var(--eb-coral-text)]">{mahjongTotalMessage(match.totalMismatch, match.totalMismatchHanchan)}</p>
      )}
      {!done && match.rankConflict && (
        <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-coral-text)]">着順が重なっています。同点の人は着順を選び直してください</p>
      )}
      {/* 自分の卓は本番でも申告可。デモは他卓を自動で進められる。 */}
      {!hideReport && !done && iAmIn && canReport && !meAbsent && (
        winner ? (
          // 勝者を申告する種目（ビリヤード）: 2人の申告が一致するまで出し直せる
          <>
            {disputed ? (
              <p role="alert" className="mt-3 text-[15px] font-bold text-[color:var(--eb-coral-text)]">申告が食い違っています。2人で確かめて、どちらかが出し直してください</p>
            ) : match.myClaim != null && (
              <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-green-text)]">申告済み・相手の申告待ち</p>
            )}
            {match.myClaim != null && (
              <p className="mt-1 text-[15px] text-[color:var(--eb-ink)]">あなたの申告: {match.myClaim === "me" ? "自分の勝ち" : "相手の勝ち"}</p>
            )}
            {/* 遊び心のある見た目（mainClass）は、直す・出し直すのボタンも主ボタンの形にそろえる（点数の種目の「申告を修正」と同じ） */}
            <Button variant={match.myClaim != null && !mainClass ? "secondary" : "primary"} onClick={onInput} className={main}>
              {disputed ? "申告を出し直す" : match.myClaim != null ? "申告を修正" : reportLabel ?? "勝敗を申告"}
            </Button>
          </>
        ) : tiebreak && match.threeGames ? (
          // ダーツの3ゲームの卓: 同点は追加の勝負をせず、この試合の欠席でない誰かが上になる人を選ぶ
          <>
            <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-ink)]">合計ptが同点です。同点の人の中から、{ops.final ? "順位が上になる人" : "勝ち上がる人"}を選んでください</p>
            <Button variant={gold ? "pay" : "primary"} onClick={onInput} className={main}>{DARTS_PICK_LABEL(ops.final)}</Button>
          </>
        ) : tiebreak && !match.tiebreakMine ? (
          <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-ink-muted)]">{pickRank ? "同点の人が着順を選んでいます" : `${rules.tiebreakLabel}待ち`}</p>
        ) : (
          <>
            {tiebreak && match.tiebreakSubmitted && (
              <p className="mt-3 text-[15px] font-bold text-[color:var(--eb-green-text)]">
                {pickRank ? "着順を選びました・同点の相手待ち" : `${rules.tiebreakLabel}申告済み・相手待ち`}
              </p>
            )}
            <Button variant={gold ? "pay" : "primary"} onClick={onInput} className={main}>
              {tiebreak
                ? match.tiebreakSubmitted ? "申告を修正" : pickRank ? "着順を選ぶ" : `${rules.tiebreakLabel}を申告`
                : ops.me && ops.reported(ops.me) ? "申告を修正" : reportLabel ?? "結果を申告"}
            </Button>
          </>
        )
      )}
      {!mine && !done && !iAmIn && demo && canReport && (
        <button type="button" onClick={onInput} className="mt-2 self-start text-[13px] text-[color:var(--eb-ink-muted)] underline">
          この卓を進める（デモ）
        </button>
      )}
    </>
  );
}

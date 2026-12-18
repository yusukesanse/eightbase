import { fireEvent, screen, waitFor } from "@testing-library/react";

/** 選手の行を押して、行の下の操作（欠席にする／取り消す）を開く。開ける行を全部開く */
export const unfold = <T extends HTMLElement>(el: T): T => {
  el.querySelectorAll<HTMLElement>('button[aria-expanded="false"]').forEach((b) => fireEvent.click(b));
  return el;
};

/** 卓（試合）の画面の「‹ トーナメント表」で大会の画面へ戻る。積んだ履歴を戻してから閉じるので、閉じるのを待つ */
export const backToBracket = async () => {
  fireEvent.click(screen.getByRole("button", { name: "トーナメント表" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: /^(試合|卓)$/ })).toBeNull());
};

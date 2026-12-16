# 開発規約・メモ（EIGHTBASE）

## プロジェクト概要
EIGHTBASEはエイトデザイン株式会社の中川新社屋向けLINEミニアプリ。
コワーキングスペース利用者向けコミュニティプラットフォーム。

主な機能:
- **メンバー管理**: プロフィール登録（3ステップ: 基本情報→会社名/職種/業種→スキル/SNS）、メンバー一覧・検索
- **カレンダー/予約**: 施設予約・イベント管理
- **麻雀リーグ**: シーズン制リーグ戦（M1/M2/M3）、CS（チャンピオンシップ）、スコア申告、3Dピラミッド表示
- **管理画面**: ユーザー管理、シーズン管理、カレンダー管理
- **招待**: メール送信（Resend）+ ワンタイムパスワード方式
- **プレビューモード**: 認証不要で全画面閲覧可能（iPhoneフレーム表示）

技術スタック: Next.js / Firestore / LINE LIFF / Vercel

**注意: Square 決済は現在無効。** 有料施設（`requirePayment=true`）はportalからオンライン予約不可。`src/lib/square.ts` は将来用に残存。

## UI 規約

### カレンダー／日時入力は必ず自作コンポーネントを使う
ネイティブの `<input type="date">` / `<input type="time">` / `<input type="datetime-local">` は**使用禁止**。
OS依存のカレンダーUIになり、デザインがバラつくため。必ず以下の自作コンポーネントを使う:

- 日付: `src/components/ui/DatePicker.tsx` … `<DatePicker value onChange placeholder />`
- 時刻: `src/components/ui/TimePicker.tsx`
- 日時: `src/components/ui/DateTimePicker.tsx`

新規画面・既存画面の修正時もこの規約に従うこと。

## クライアントキャッシュ運用（portal 表示の高速化）

再訪時の「空白/スピナー」を減らすため、**表示の高速化に限定した**軽量クライアントキャッシュを使う。
鮮度・整合性の最終判断は必ずサーバーに残し、キャッシュは UX 改善のためだけに使うこと。

### 仕組み
- `src/lib/swrCache.ts` … sessionStorage ベースの stale-while-revalidate helper（保存時刻つき / キーごとTTL）。
- `src/hooks/useStaleWhileRevalidate.ts` … 「前回値を即表示 → 裏で再取得 → 差し替え」を行う React hook。
  - 初回（キャッシュ無し）だけ `isLoading`、裏更新中は `isValidating`（"更新中" 表示に使う）。
- `src/lib/timelineCache.ts` … 掲示板専用の軽量キャッシュ。
- 保存先は原則 **sessionStorage**（共有端末・アカウント切替で個人データが残らないよう、セッション終了で消える側を既定にする）。
- 全 API fetch は `cache: "no-store"`、対応する API も `Cache-Control: no-store` を返す（鮮度管理はクライアント側に一元化）。

### キャッシュしてよい対象（TTL）
- 施設一覧 `facilities`（10分）、メンバー一覧/プロフィール `members`（5分）、ニュース `news`・イベント `events`（3分）、掲示板 `timeline`（30秒）。

### ⚠️ 注意して扱う対象（短時間 + 「更新中」表示 + サーバー再検証前提）
- **空き状況** `avail:*`（30秒）… 古い表示はダブルブッキングの原因。前回表示を残しつつ常に裏で取り直し、古い可能性がある間は「更新中」を出す。**予約確定は `POST /api/reservations` が `checkAvailability` で必ず再検証**（409 ALREADY_BOOKED）するため、表示が多少古くても事故にはならない。この再検証を外さないこと。
- **自分の予約一覧**（`/my-reservations`）… 現状はキャッシュせず都度取得。もしキャッシュするなら短時間に限定し、予約作成/キャンセル後は必ず破棄すること。
- **マイページ** `mypage`（個人データ: 投稿数・予約数・スキル等）… `ttl:0` で毎回 revalidate（前回値は即表示しつつ常に最新を取得）。個人データなのでキャッシュしすぎない。

### ❌ キャッシュ禁止（常に都度取得 / サーバー判定）
- **認証状態**（`/api/auth/check` の authorized）
- **profileComplete**（プロフィール完了判定）
- **決済状態**（金額・残高・課金可否）
- **予約確定処理**（`POST /api/reservations` の空き再検証）

### ユーザー切替時のキャッシュ破棄
- ログイン/ログアウト等で認証状態が変わるときは `clearAuthCache()`（`src/components/AuthGuard.tsx`）が
  `clearAllCache()` + `clearPostsCache()` を呼び、全表示キャッシュを破棄する。
- さらに AuthGuard は `/api/auth/check` の `lineUserId` をキャッシュ所有者（`getCacheOwner`/`setCacheOwner`）と
  突き合わせ、**ユーザーIDが変わっていたら**前ユーザーの表示キャッシュを破棄する（明示ログアウトを経ない切替の保険）。
- 新しい画面でキャッシュを足すときも、これらの破棄経路（`clearAllCache` 対象 = `swr:` プレフィックス）に乗ること。

## ブランチ運用
- `develop` で作業 → 確認後 `main` に反映（**fast-forward のみ**）。
- 本番は `main`（Vercel 本番デプロイ）。
- ⚠️ **cherry-pick で `main` に写さない。** 2026-09-04 まで「develop 専用の検証データ投入を除いて main へ cherry-pick」
  していたため履歴が分岐し、LINE 配信失敗の検出や請求管理の照合など**本物の修正が本番に届いていなかった**。
  同日に `main` を `develop` と同じ位置へ揃えた（旧 main は tag `archive/main-2026-09-04`）。
- 「develop に入れたものは本番に行く」前提。**まだ本番に出せないもの（お金が動く機能など）は feature ブランチに留める**
  （例: `feature/square-refund` はサンドボックスで通してから develop へ）。
- develop 専用の検証ツール（`/admin/demo-data` 等）は `isProduction()`（`NEXT_PUBLIC_APP_ENV=production`）で
  非表示・API 404 にしてあるので main に入っていてよい。新しく足すときも同じガードを必ず入れる。

## 麻雀リーグ（現行仕様の要点）
- シーズンは**種目別**（`Season.gameCategory`）。麻雀の処理は `getActiveSeason("mahjong")`。
- リーグ戦: **「参加する」＝参加費の支払い（下記 2026-09-07）** → **GMがゲーム開始（＝受付締切）** → **GMが半荘ごとに卓を手動振り分け** → 各自スコア申告(ミニアプリ) → 通算アベレージで順位 → 月次でリーグ確定(M1/M2/M3)。
- スコアは利用者がミニアプリで申告。管理画面は確認・修正のみ。
- CS（チャンピオンシップ）: **定員つき参加受付＋管理者の手動編成**（2026-10-08〜）。詳細は下の「麻雀CS（定員つき参加受付＋手動編成）」。旧方式（誰でも参加可・開催日に自動生成）のCSは閲覧のみ。
- 日程の種別は**リーグ戦のみ**（CSは麻雀CSタブで個別管理）。
- 利用者アプリのタブ: **リーグ / 参加 / 対戦記録 / CS / ルール・約款**（タブ名は4種目で統一）。
  「対戦記録」タブは**その開催日の参加者にだけ**中身を出す。それ以外は共通の
  `DayTabPlaceholder`（「参加当日に表示されます」）を出す＝4種目で同一。
  ⚠️ 判定は **`if (!day || !day.iAmParticipant)`** と書くこと。`day &&` で条件づけると
  シーズン未作成・APIエラーで day が null のときに進行UI（GM選出ボタン等）が
  非参加者に見えてしまう（実際に本番で発生）。

### 麻雀「参加する」＝参加費の支払い（2026-09-07）／未払いも席を持つ（2026-09-11）
以前は「参加する」（席を押さえる）→ 別ボタン「支払いする」の2段階で、**1回目のボタンで参加できたと思い込み未払いのまま当日を迎える**事故が多発した。
2026-09-07（WP2）で「参加する＝支払いへ進む」にし、期限切れの仮押さえは席を返す設計にしたが、**支払い前の人が本人にも他の参加者にも見えなくなり
「予約したのに消えた」が続出**したため、2026-09-11 に**未払いも席を持つ**（旧UIと同じ）へ戻した。払わない人で満員になり得るリスクは表示の分かりやすさを優先して受け入れている。
- `POST /api/mahjong/entries`（会員・ゲスト）は **Square リンクを発行して `paymentStatus:"pending"`（15分＝`PENDING_TTL_MIN`）で entry を作り、`paymentUrl` を返す**。
  リンク発行に失敗したら entry を作らない（席だけ押さえて払えない状態を残さない）。staff は従来どおり `status:"paid"`。
  リンク発行と pending 化の実体は `src/lib/mahjongEntryPayment.ts` の1箇所（pay ルートも同じ関数を呼ぶ。**コピーしない**）。
- **席（定員8名）・参加者一覧（および再有効化時の月1回制限）は `isActiveMahjongEntry()`（`src/lib/mahjongEntryStatus.ts`）で数える**:
  有効＝ `paid` / `reserved`（お支払い確認中・未払い） / `cancelRequested`。`refunded` / `cancelRejected` だけ席を持たない。
  片方だけ別の数え方にすると「画面は満員なのに参加できる」がすぐ起きる。
- 利用者に見える状態は **未参加 / お支払い確認中（15分） / 未払い / 参加確定** の4つ。参加タブ（`MahjongJoinTab`）は pending 中に
  「お支払い画面に戻る」（保存済み `paymentUrl`）「支払いを終えたのに確定しない」（`complete` を再実行）「参加をやめる」（DELETE）を出す。
  タブを開いたとき期限内 pending があれば `complete` を自動で1回試す（戻りが届かなかった人の救済。失敗は黙る）。
- **未払い**（`isUnpaidMahjongEntry()`＝ `reserved` で期限内 pending でない。旧UIの「参加確定（未払い）」と期限切れの仮押さえ）:
  `GET ?mine=1` は `unpaid:true`、`?eventDate=` は `displayStatus:"unpaid"` で**名前入りで他の参加者にも見せる**（`count`/`full` にも数える）。
  終了した開催日の未払いは `mine=1` に返さない（もう払えない）。
  ⚠️ **未払いの人を支払いへ進めるときは保存済み `paymentUrl` を使わず、必ず新しいリンクを発行し直す**
  （`POST /api/mahjong/entries` の既存 entry 分岐・`pay` ルートとも `isPendingMahjongEntry()` が真のときだけ保存済み URL を返す）。
  期限切れの古い注文で払うと `complete` が 410 を返して返金対応になる（2026-08-03 と同じ構図）。再発行では entry を作り直さない（`enteredAt`＝先着順を保つ）。
  払わない・来ない人は本人の「参加をやめる」（DELETE）か、管理画面の参加者削除で外す。
- `POST /api/mahjong/entries/pay` は期限内 pending に **保存済みの paymentUrl を返す**（旧 409 `PENDING_EXISTS` は廃止。参加した瞬間に pending になるため）。
- `DELETE` は pending（期限内外問わず）を本番でも消せる（入金前なので返金なし）。paid / cancelRequested は従来どおり拒否。
- ダーツ／ビリヤード／ポーカーは**未変更**（開始時刻が締切・未払いも名簿に出る）。揃えるなら別途設計。
- 参加タブの「あなたの参加状況」はカレンダーが表示している月の分だけ出す（`MonthCalendar` の `onMonthChange`）。
- 回帰テスト: `__tests__/unit/api/mahjongEntryJoinIsPay.test.ts`。

### 麻雀の任意開催日と開催日別参加費（2026-09-25）
- `mahjongSchedule` のリーグ日程が1件以上あれば、曜日に関係なく登録日を開催日とする。
  管理の参加者・卓一覧の日付候補は日程と卓が存在する日の和集合。0件のときだけ従来の毎週土曜−休催にフォールバック。
- 日程の `entryFee` は1〜100,000円の整数。未設定・不正な旧値・日程0件では `MAHJONG_ENTRY_FEE`（3,000円）。
  旧自動採番IDを含め `where("seasonId", "==", ...)` で解決し、新規参加は開催日と料金を1回のクエリで読む。
- 管理の単日/一括追加は料金必須。既存リーグ日程docがある日には entryFee を一切書かず、未設定も維持する。料金変更は日程のPATCHのみ。
  PATCHは既存entriesに触れない。他3種目には料金フィールドを保存・返却しない。
- 決済発行時の **`entry.paymentAmount` が正**。後から日程料金を変えても既存entryには影響しない。
  期限内pendingは保存URLを再利用。再発行は席を保持するentryの有効な保存額（1〜100,000円の整数）を優先し、失効済み・保存額不正の場合は日程料金を使う。
  管理者の支払い済み追加も日程料金を使い、有効な既存のpaymentAmountは保持する。
- 休催API `POST /api/admin/mahjong/closed-dates` は実在する日付なら任意の曜日を受け付ける。
- 回帰テスト: `mahjongEntryJoinIsPay.test.ts`、`adminScheduleFees.test.ts`、`mahjongEntryCompleteAmount.test.ts`、
  `adminMahjongEntryAdd.test.ts`、`adminGamesEntryAdd.test.ts`、`gameEntryFees.test.tsx`。

### 参加費 Square 決済の戻り先 ← ロールで壊れるので注意（2026-08-03 本番障害）
**戻り先は必ず `/games`（全ロールが入れる唯一の共通導線）。会員専用ルートにしないこと。**
定義は `src/lib/gamePaymentReturn.ts` の1箇所だけ。pay ルート・`GamesHub`・`/info` はここを参照する。

- 起きたこと: ゲストが参加費を払ったのに当日「未払い」で参加できなかった（**ゲストのみ**）。
- 原因: 戻り先が `/info?dartspay=<entryId>` だった。`/info` は会員専用なので
  `AuthGuard` が role=guest を弾き `router.replace("/games")` → **クエリごと消える** →
  `?dartspay=` を読む確定処理が動かず `/api/{game}/entries/complete` が呼ばれない →
  エントリーは `paymentStatus: "pending"` のまま＝当日名簿で未払い。
  会員は `/info` に入れるため転送が成功し、**ゲストだけ**が壊れた。
- 直したこと:
  1. 戻り先を `/games` に変更（`gamePaymentReturnPath()`）。ロールで壊れない構造にする。
  2. `AuthGuard` がゲーム限定ロールを送り返すとき、**決済パラメータを引き継ぐ**
     （`gamesOnlyRedirectTarget()`）。発行済みで未確定の古い `/info` 戻りリンクの救済。
  3. パラメータ↔種目の対応が pay ルート4本・`GamesHub`・`/info` に散っていたのを1箇所に集約。
     散っていたせいで「どのロールがどのパスに入れるか」と噛み合っているか誰も検証できなかった。
- ⚠️ `isGuestAllowedPath()`（AuthGuard）と `GAME_PAYMENT_RETURN_BASE` は**必ず一致させる**。
  片方だけ変えると同じ障害が再発する。回帰テスト `__tests__/unit/lib/gamePaymentReturn.test.ts`
  が「戻り先がゲスト許可パス配下か」を検証している。
- ⚠️ 仮押さえTTLは15分（`PENDING_TTL_MIN`）。確定が走らないまま15分過ぎると
  `complete` は 410 を返し**返金**へ回る＝**利用者側の操作では二度と支払い済みにできない**。

#### 取りこぼしの復旧（管理画面「参加費・返金」タブ → 入金確認待ち）
課金は成立しているのに未払いのまま残ったエントリーを、管理者が支払い済みに戻せる。
上記障害の復旧用に作ったが、通常運用の取りこぼしの受け皿でもある。
- 管理者が却下（cancelRejected）した依頼も、期限内なら本人が再度キャンセルして自動返金できる（意図した仕様。却下は「参加を続ける」意思表示ではなく、単に自動返金ができなかった／保留にしたという記録に過ぎないため）。
- 実体は `src/lib/gameEntryPayment.ts`（4種目共通）。API は `/api/admin/games/payments`
  （GET=候補一覧 / POST=確定）。**種目別に4本コピーしない**（同じ処理の分散が今回の事故の温床）。
- ⚠️ **必ず `verifySquareOrderPayment()` で入金を照合してから paid にする。**
  ここを外すと管理操作だけで未払いを支払い済みにできてしまう。未入金なら 402 で弾く。
- ⚠️ `squareOrders/{orderId}` に `refundPending` / `expiredRefund` が記録済みの注文は
  **支払い済みにしない**（返金と参加の二重取りになる）。返金タブ側で処理する。
- 当日名簿（`{game}DayState.participants`）の `paid` にも反映する（complete と同じ）。
  ここを忘れると「支払い済みなのに進行に入れない」が残る。
- 監査ログ `payment.markedPaid` に実行者・注文ID・決済IDを残す。
- 回帰テスト: `__tests__/unit/lib/gameEntryPayment.test.ts`（未入金は paid にしない／
  返金済み注文は拒否／当日名簿へ反映／冪等）。


#### 参加費の期日前キャンセルは Square 自動返金（2026-09-25・例外は本人操作のみ）
4種目の `POST /api/{game}/entries/cancel-payment`（本人・支払い済み・開催日の前日まで）だけが
Square の返金 API を呼ぶ。利用者操作で全額返金し、entry を `refunded` にするための例外。
- 実体は `src/lib/gameEntryPayment.ts` の `cancelPaidGameEntryWithRefund()`。**4種目でコピーしない**。
- 流会・施設予約・管理者の返金記録・入金確認待ちの取りこぼしは、従来どおり Firestore の状態だけを書き換える。
  実返金が必要な場合は Square へ手動でログインして返金する。
- Square の返金呼び出しが失敗（例外・REJECTED・FAILED）し、既に全額返金済みとも確認できなければ、
  entry は `paid` のまま一切書き換えない（`cancelRejected` からの再依頼も元の状態を保持）。
  利用者へ 502 を返し、管理者へ通知する。成功時は管理者通知を出さない。
- idempotency key は `gr_` + `sha256(game:entryId:orderId)` の先頭40文字。
  同じ entry・同じ注文への再実行は必ず同じキーで、Square 側の二重返金を防ぐ。
- `canTransition` の遷移表は変更しない。`paid→refunded` は表に無いため、
  この関数は `deriveStatus` を明示チェックしてから書き込む、状態機械を経由しない例外的な書き込み。
- PENDING / COMPLETED の受付、または既存の全額返金を確認したら `refunded` を反映する。
  `paymentStatus` は `cancelRequested` に揃え、月ロックは元の開催日と一致するときだけ解放する。
- 返金済みかどうかの判定は必ず `deriveStatus` で行う。`paymentStatus` を直接見ない
  （ダーツ/ビリヤード/ポーカーの `paymentStatus` は返金後も `cancelRequested` のまま残るため）。
- 返金済みの entry へ再度参加表明すると、新規の参加として扱われる（定員・月1回を再判定し、
  前回サイクルの決済フィールドは消える）。

#### 管理者が参加者を「支払い済み」で追加する（麻雀・2026-08-22）
参加費を受け取り済みの人を、管理画面から**その開催日の参加者（支払い済み）として足せる**。
場所: 管理 → シーズン（麻雀）→ **参加者タブ**（`MahjongEntryAdminPanel`）。
API は `POST /api/admin/mahjong/entries`（`{ seasonId, eventDate, lineUserId, markPaid }`。既定 `markPaid=true`）。
- **作った理由**: 支払い済みの人がミニアプリでキャンセルすると entry は `cancelRequested`/`refunded` になるが、
  Square 側で返金していなければ**入金は成立したまま**。この人を卓に戻す手段が利用者にも管理者にも無かった
  （締切後は再表明できない／既存の「入金確認待ち」は `paymentStatus="pending"` ＋注文ID がある人しか救えない）。
- ⚠️ **意図的にチェックしないもの**: 受付締切（`entryClosedAt`）・定員8名・月1回制限。
  例外対応そのものなので管理者判断で押し切れるようにしている。締切後に足しても
  GM の卓振り分けプールは毎回 `mahjongEntries` から作り直すので**次の半荘から着席できる**。
- ⚠️ **Square の入金照合はしない**（現金・振替も足せるようにするため）。代わりに監査ログ
  `entry.adminAdded` / `entry.adminRemoved` に実行者・前後の状態を必ず残す。
  入金照合が要るケース（決済リンク発行済みで未確定）は従来どおり「参加費・返金」タブを使う。
- entry の docId は利用者側と同じ `buildMahjongEntryId()`。**独自形式にしないこと**（同じ人が二重に載る）。
  再追加時は `enteredAt` を保つ（卓振り分けの FIFO 順が入れ替わる）。`merge: true` なので
  `paymentTransactionId` は消さない。月ロックは今までどおり書く。
- アクティブシーズン以外には追加できない（body の `seasonId` 不一致は 409）。当日進行がアクティブ基準のため。
- 回帰テスト: `__tests__/unit/api/adminMahjongEntryAdd.test.ts`。

#### 日程タブから4種目共通で参加者を追加する（2026-09-02）
上記の麻雀の処理を **`src/lib/adminGameEntry.ts`（`addGameEntryByAdmin`）に1本化**し、
`POST /api/admin/games/entries`（`{ gameCategory, seasonId, eventDate, lineUserId, markPaid }`）から4種目で使える。
麻雀の `POST /api/admin/mahjong/entries` もこれを呼ぶ薄い皮（**種目別にコピーしない**）。
UI は管理 → シーズン → 日程タブ（`GameScheduleCalendar`）の参加者一覧下「＋ 参加者を追加」。
- ⚠️ **当日名簿の扱いが種目で違う。** 麻雀は卓振り分けプールを毎回 entries から作るので締切後も追加可（従来どおり）。
  ダーツ/ビリヤード/ポーカーは「ゲーム開始」で `{game}DayState.participants` が確定し順位ptがその名簿基準なので、
  **開始後に名簿にいない人は 409 `DAY_STARTED`**（GM の参加剥奪が確定後に不可なのと同じ理由）。
  名簿に**未払いで載っている人**だけは `paid=true` に立てる（支払い完了APIと同じ扱い）。`finishedAt` があれば 409 `DAY_FINISHED`。
- 入金照合はしない・月ロックは書く・監査 `entry.adminAdded`（`meta.rosterUpdated` 付き）は麻雀と同じ。
- 回帰テスト: `__tests__/unit/api/adminGamesEntryAdd.test.ts`。

### 「参加は同じ月に1回まで」と、その解除（2026-09-25 機能停止）
- **2026-09-25: `src/lib/monthlyEntryExempt.ts` の `MONTHLY_ENTRY_LIMIT_ENABLED: boolean = false` で4種目共通の月1回制限を停止。**
  同月の別日にも参加できる。利用者の月1回案内・管理ユーザー詳細の免除操作も非表示。
  コード・データ・月ロックの読み取り/書き込み/解放・409応答は残置し、**true に戻せば制限・免除・表示がすべて復活する**。
- 制限の実体は各種目の `POST /api/{game}/entries` と月ロック `{game}MonthlyLocks/{seasonId}_{userId}_{YYYY-MM}`。
  有効化時は、ロックが指す別日の entry が実在するときだけ409（`monthlyLimit: true`）。stale ロックは自己回復する。
- 個別免除は `authorizedUsers.monthlyEntryExempt`（boolean）。`isMonthlyEntryExempt` と
  `PATCH /api/admin/users` の保存処理は変更しない。再有効化時はユーザー詳細で免除を操作できる。
- 停止中も免除ユーザーと同様に月ロックを書き、最後に参加した日を保持する。
  定員・受付締切・参加費・支払い要否は従来どおり。
- `GET /api/{game}/entries?mine=1` の `monthlyExempt` は引き続き返すが、停止中は表示・参加可否を分岐させない。
- 回帰テスト: `__tests__/unit/api/gameEntryMonthlyExempt.test.ts`（4種目で同月2日目の参加・月ロック維持・定員）、
  `__tests__/unit/lib/monthlyEntryExempt.test.ts`。

### 参加受付の締切 ← 種目で違うので注意
- **麻雀**: 従来どおり **GMが「ゲーム開始」を押した瞬間が締切**（`entryClosedAt`）。
  日程の開始/終了時刻は**設定できるが締切には効かない**（表示・目安）。
- **ダーツ / ビリヤード / ポーカー**: **開催日の開始時刻(JST)が締切**（`src/lib/entryDeadline.ts`）。
  GMを参加者の中から選ぶため、「締切しないとGMを決められない／GMがいないと締切できない」循環を避ける。
  - 締切までに**参加表明した人（未払い含む）＝その日の参加者**。締切後は新規の参加表明のみ不可。
  - **未払いの人は名簿に出るが進行には参加しない**（申告・順位計算の母数から外れる＝`{game}DayMember.paid`。
    旧データは `paid !== false` で支払い済み扱い）。当日その場で支払えば `paid=true` になり参加できる
    （支払い完了APIが当日名簿にも反映する）。**GM/ディーラーは支払い済みの人から選ぶ**。
    開始可否の人数判定も支払い済みで数える。
  - 来ない人・払わない人は**GMが参加剥奪**できる（`DELETE /api/{darts,billiards}/day/participant`）。
    **ポーカーは参加剥奪を作らない**（ディーラー主導のため）。来ない人の分は**ディーラーが代理入力**して確定する（ディーラー自身もプレイヤーとして入力する・2026-11-26〜）
    （`PokerGameTab` の未申告者入力欄）。未払いの人はそもそもプレイヤー一覧に出ないので確定を妨げない。
    ただし**確定済みが出た後は不可**（ダーツの順位ptは参加者全体の相対順位で毎回再計算されるため、
    後から人数を変えると確定済み種目の他の人のptまで動く）。ビリヤードは記録済みの試合がある人は不可。
  - **未払いの人も締切後に支払える**（当日その場で支払う運用）。本日終了後は不可。
  - **締切後は参加表明も取消もできない**（「締切までに表明した人＝参加者」なので抜けられると名簿が崩れる）。
    来られなくなった人は当日GMが参加者から外す。
  - 「ゲーム開始」は受付締切ではなく**進行開始**。開始時刻を過ぎるまで押せない。
  - 開始時刻は日程doc `{game}Schedule.startTime`。日程の登録時（単日・一括登録とも）に毎回入力する
    （シーズン共通の既定時刻の設定は廃止済み）。一括登録は明日以降の登録済みの日の時刻だけを入力した時刻で上書きする
    （今日・過去の登録済みの日の時刻と麻雀の参加費は変わらない）。イレギュラー対応（個別の日だけ時刻を変える）は引き続き
    日程カレンダーで日付ごとに上書きできる。
  - ⚠️ 本番は TZ=UTC。締切判定は `+09:00` を明示して組み立てる（`isPastEntryDeadline`）。
    テスト `__tests__/unit/lib/entryDeadline.test.ts` で境界値を固定。
  - ※ 流会時の返金対象は従来どおり `deriveStatus === "paid"` で絞る（参加者の定義とは別）。

### 過去の開催日の対戦結果を遡る（参加タブのカレンダー・4種目共通）
参加タブのカレンダーで**過去の開催日を選ぶと、その日の順位（当日成績）が出る**。
サーバー（`GET /api/{game}/standings/day`）も表示側も以前から対応していたが、
`MonthCalendar` が**当月より前へ戻れなかった**ため当月内の過去日しか辿れなかった（2026-08-10 修正）。
- 遡れる下限は `MonthCalendar` の `minMonth`（"YYYY-MM"）。判定は `src/lib/gameCalendarRange.ts` に集約
  （`calendarMinMonth()` / 案内文の出し分けは `canBrowsePastMonths()`）。**種目ごとにコピーしない。**
- 下限の材料は「クライアントが持っている開催日データの最も古い月」＝ 開催日集合（`{game}Schedule`）＋
  自分の参加日。麻雀だけ**アクティブシーズンの開始日**も渡す（日程未登録＝毎週土曜フォールバックのシーズンでも遡れるように）。
- ⚠️ **下限をこれ以上ゆるめない（「無制限に遡れる」にしない）。** 日程APIも当日成績APIも
  **アクティブシーズン基準**なので、前シーズンまで戻せると「全日グレーで選べない月」か
  「成績はまだありません」の誤表示になる。過去シーズンはリーグタブのシーズン切替で見る。
- `minMonth` 未指定の呼び出し（施設予約・管理の日程カレンダー）は**従来どおり当月止まり**。
- 回帰テスト: `__tests__/unit/lib/gameCalendarRange.test.ts`。

### ゲームマスター（GM）運用 ← 当日フローの中心
- **シーズン固定GM（`Season.gameMasterIds`）を使うのは麻雀だけ。** 管理画面のシーズン編集でも
  GM欄は麻雀を選んだときしか出ない（`GM_DAY_FLOW_GAMES`）。
  - ダーツ / ビリヤード … **開催日ごとに参加者が「GMをやる」で自己選出**（`src/lib/dayGameMaster.ts`）。
    保存先は `{game}DayState.gmUserId` / `gmDisplayName`。進行系APIの認可は `isDayGm()` に一本化。
    **交代可**（担当が帰ると当日フローが詰むため）。UIは `DayGmBanner`（当日タブの先頭）。
    ⚠️ `startDartsDay` / `startBilliardsDay` は当日stateを `tx.set` で**全上書き**するので、
    新stateを組むとき `gmUserId`/`gmDisplayName` を必ず引き継ぐこと（落とすと開始直後にGM不在＝全操作403）。
    回帰テスト: `__tests__/unit/lib/dayGameMasterTx.test.ts`。
  - ポーカー … 試合ごとにディーラーを自己選出（GMの概念なし）。**1試合＝30分・チップ入力は1回**（2026-11-26）。
    以前は30分の中で何回も勝負して毎回入力していたため、入力回数が多すぎるという指摘を受けて変えた。
    - **ディーラーもプレイヤー**（自分のチップを入れる。代理入力・確定もできる）。母数は `playersOfGame`（`src/lib/pokerDay.ts`）と
      `GET /api/poker/day` の `playerIds` で**必ず一致させる**（片方だけ変えると「全員入れたのに確定できない」になる）。
      過去の試合はディーラーの reports が無いが、`computePokerDay` は reports にいる人だけを数えるのでそのまま正しい。
    - 30分たつと入力へ自動で切り替わる。判定は `effectivePokerGameStatus`。⚠️ **GET では書き込まない**（全員が8秒ごとにポーリングするため）。
      保存値の書き直し（`reporting`・`endedAt=startedAt+30分`）は、申告・確定・終了のトランザクションの中だけで行う。
    - 本日終了は `POST /api/poker/day/confirm` の `finishDay:true`（`finishedAt` を書く）。確定と同時に行うほか、次の試合が
      確定済み／ready のときは直前の試合のディーラーと ready のディーラーだけが終了できる（ready の試合は取り除く）。
    - ⚠️ 試合の途中（reporting）で本番反映すると、プレイしていないディーラーの入力が無いと確定できない。開催時間外に反映する。
    - 画面は `PokerGameTab.tsx`＋`PokerTimer.tsx`（フェルト調・`pokerDayTheme.tsx`）。回帰テスト: `pokerDayTx.test.ts` / `pokerDayRoute.test.ts` / `pokerGameTab.test.tsx`。
- 以下は**麻雀の**GM仕様。GM は `Season.gameMasterIds`（管理画面のシーズン編集で複数選択）。**空 = 従来どおりの自動進行**（後方互換）。
- **⚠️ 本番のアクティブな麻雀シーズンには GM を1名以上設定すること。** 未設定だと受付が締まらず、流会もできない。

#### 麻雀の「当日GM」（登録GMが複数いる日は1名に絞る・2026-09-04）
- 起きたこと: 登録GMが2名同じ日に参加し、**両方の画面にGMパネルが出て想定していない人が進行した**。
  麻雀には「今日は誰がGMか」の概念が無く、登録GM全員が常に同じ権限だった。
- 仕組みは `src/lib/mahjongDayGm.ts` に1本化。進行API 6本（`day/start` `assign` `assignment` `cancel` `finish` `table`）の
  認可は **`getMahjongDayGmAccess().isGm`**。`isGameMaster()` 単体で認可しない。
  - **資格者 = 登録GM ∩ その日の参加表明者**（`mahjongEntries`。cancelRequested / refunded は除く）。
    登録GMでも参加表明していなければ操作できない → 進行だけしてほしい人は管理画面の日程タブで参加者に追加する。
  - 資格者 **1名** → 暗黙にその人が当日GM（追加操作なし＝従来どおり）。「ゲーム開始」時に `mahjongDayGm` へ明示的に記録する。
  - 資格者 **2名以上** → 誰かが「GMをやる」（`POST /api/mahjong/day/gm`）を押すまで**誰も進行できない**。他の資格者は「交代する」で引き継げる（本日終了後は不可）。
  - 資格者 **0名** → 誰も進行できない。
  - 当日GMに決まった人が **GM登録を外された／参加をキャンセルした**ら権限を失い、残りの資格者で再判定する（gm doc の値を無条件に信用しない）。
- 当日GMの保存先は **専用コレクション `mahjongDayGm/{seasonId}_{eventDate}`**。⚠️ `mahjongDayState` に混ぜないこと
  （`startDay()` は dayState が存在すると初期化を飛ばすので、開始前に GM だけ書くと round 等が入らない日ができる）。
  管理者の「当日進行リセット」（`DELETE /api/admin/mahjong/day-states`）はこの doc も一緒に消す。
- 「GMをやる」バナー（`MahjongDayGmBanner`・対戦記録タブ）は**資格者にだけ**出す。当日GET `/api/mahjong/day` の
  `dayGm` はそのための表示用で、登録GMでない人には Firestore を読まずに返す（12秒ポーリングの読み取りを増やさない）。
- 回帰テスト: `__tests__/unit/lib/mahjongDayGm.test.ts` / `__tests__/unit/api/mahjongDayGmRoute.test.ts`。

#### ⚠️ 「ゲーム開始」の人数判定は `deriveStatus` で数える（2026-09-04 本番）
社員1名＋会員3名の4名で「ゲーム開始」を押せなかった。社員（staff）は参加費免除で entry に `status:"paid"` だけが書かれ
`paymentStatus` が無い。GM画面のプール・卓振り分け・流会は `deriveStatus()` で数えて社員を含むのに、
開始判定の `fetchPaidParticipants`（`src/lib/mahjongDay.ts`）だけが `paymentStatus === "paid"` で数えていた
＝画面は「支払い済み4名」なのにサーバーは3名と判定して「当日はまだ開始できません」。
**「支払い済み」の判定は必ず `deriveStatus(e) === "paid"`**。`paymentStatus` を直接見ない。
回帰テスト: `__tests__/unit/lib/mahjongDayStart.test.ts`。
- 当日の流れ:
  1. GM が「ゲーム開始（受付を締め切る）」→ `mahjongDayState.entryClosedAt` を打刻。**押した瞬間が締切**で、以降は参加表明も参加費の支払いも不可（`POST /api/mahjong/day/start`）。支払い済み4名未満は開始できない。
  2. GM が半荘ごとに卓を手動振り分け（`POST /api/mahjong/day/assign`）。**卓はちょうど4名**、余りは待機（抜け番）。
  3. 確定すると振り分けUIは畳まれ、**二重確定はサーバーが409で拒否**。両卓の申告が揃うと round+1・`awaitingAssignment=true` に戻り、UIが自動復帰する。
  4. 人数不足・雨天等は GM が「この開催日を中止（流会）」（`POST /api/mahjong/day/cancel` → `cancelDay`）。人数の下限なし。**卓が立っていたら409**（成績が壊れるため）。
- **廃止済み**: `Season.mahjongStartTime`（時刻による支払い締切）／`cron/mahjong-forfeit`（人数不足の自動中止）／参加タブの卓確認（`day/snapshot` API）。

**GM実装で踏んだ罠（壊さないこと）**
- 対象の半荘は**サーバーの `dayState.round` が唯一の真実**。クライアントから `round` を受け取らない。
- `advanceDayIfRoundComplete` の `tx.set(dayRef, …)` は**既存フィールドを引き継ぐ**（`entryClosedAt` を落とすと半荘ごとに「ゲーム開始」へ戻る）。
- `awaitingAssignment=true` の間に残る卓は自動進行時代の**残骸**。ロックにも下書きにも使わない（`isAssignmentLocked`（`src/lib/mahjongAssign.ts`）を GET/POST で共有する）。
- 卓振り分けUIは **Pointer Events**（`MahjongGmAssignPanel.tsx`）。HTML5 の drag はタッチで発火せず、LINEミニアプリでは動かない。`Chip`/`DropZone` はトップレベルで `memo` 化し、指の座標は ref + `requestAnimationFrame` で `transform` を直接書く（state に入れると毎フレーム再マウントしてカクつく）。

#### 管理者が対戦結果を手入力する（紙運用・障害時の後入力）
アプリを通さず紙で付けた結果を、管理画面から**1日ぶんまとめて**入れられる。
2026-08-01 はゲストが参加できない不具合（`gamePaymentReturn` 参照）で申告できず紙運用になった。
- 場所: 管理 → シーズン（麻雀）→ **卓一覧タブ → 「＋ 過去の対戦結果を入力」**。
- 入力は現場の順序に合わせる: **① その日の参加者を選ぶ → ② 実施した卓数（半荘数）→ ③ 卓ごとに1〜4位の持ち点**。
  席の候補は①で選んだ人だけに絞る（4人×N卓ぶん毎回全利用者から検索させない）。
  ②はアベレージの母数になるので明示的に入れさせる。空のまま残した卓は送らない。
- API は `POST /api/admin/mahjong/tables`（`{ seasonId, eventDate, tables: [{ members }] }`）。
  **複数卓を1リクエストで受ける**（1卓ずつ投げると途中で失敗して半端に残る）。batch で一括コミットし、
  形が不正な卓があれば「2卓目: …」と何卓目かを示して 400＝**1件も保存しない**。
  `round` は既存卓の最大値の続きから振る（第n半荘の重複表示を避ける）。
- **参加者はアプリ利用者なら誰でも選べる**（参加表明の有無を問わない・ゲスト含む）。
  候補は `GET /api/admin/games/participants`（`authorizedUsers` の active かつ LINE 連携済み）。
  ⚠️ ここで**ゲストを除外しないこと**（ゲスト救済がこの機能の目的）。`/api/members` は使わない。
- 検証は利用者申告と同じ `validateTableReports`（合計100,000点・順位1〜4が1人ずつ）。
  通らない卓は **`reporting`＝集計対象外**で保存（通算順位を汚さない）。UIで合計と過不足を常時表示する。
- 表示名・アイコンは**サーバーが `authorizedUsers`/`users` から解決**する（クライアント値を信用しない）。
- `createdBy` は `admin:<メール>`。監査ログ `table.adminCreated` に残る。
- ⚠️ 麻雀の通算順位は `scores` ではなく **`mahjongTables`** から計算する（`computeStandings`）。
  ダーツ/ビリヤード/ポーカーは `scores` 集計なので、同じ手入力を作るなら別実装になる（未実装）。
- 卓が0件の日でも開催日セレクタと入力フォームを出す（以前は0件だと何も出ず入力できなかった）。
- ⚠️ **着順は入力させず持ち点から決める**（`deriveRanksFromPoints`）。`validateTableReports` の最後に
  「点数が多いのに順位が下はNG」の整合性チェックがあるため、行順＝着順にすると
  点数順に並べ替えて入れない限り落ちる。実際に 2026-08-01 の5卓が全て「申告待ち」になった
  （合計100,000点・順位1〜4は満たしていたのに、点数と着順が逆転していた）。
- 卓ごとに **第n半荘（省略可＝続きの番号を自動）と A〜D 卓ラベル**を指定できる（2026-09-07）。同じ半荘に A/B 卓が立つ日を後入力するため。
  省略した卓だけ続き番号を振る（指定した卓は数えない）。ラベル未指定なら `tableLabel` を書かない（当日進行で生成した卓と同じ形）。
- 申告待ちの卓には**「確定」ボタン**を出す（`PATCH .../tables/[tableId]` に `{ action: "confirm" }`）。
  持ち点から着順を振り直してから検証するので、着順を付け間違えた卓を救済できる。
  検証に通らない卓は申告待ちのまま理由を返す（通算順位を壊さない）。
- ⚠️ **合計が100,000点でなくても管理者は確定できる**（2026-09-07・`{ action: "confirm", force: true }`）。
  紙の記録が欠けている・書き間違いで合計が合わない卓を順位表に載せるための例外。順位は持ち点から振り直す。
  **4名全員の持ち点が入っていることは必須**（未入力は force でも確定しない）。`reviewReason` に合計点を残し、
  監査ログ `table.adminForceConfirmed` に実行者と合計点を必ず書く。UI は「合計が N 点です。管理者権限で確定しますか？」と確認してから送る。
  回帰テスト: `__tests__/unit/api/adminMahjongTableConfirm.test.ts`。
- 回帰テスト: `__tests__/unit/api/adminMahjongTableCreate.test.ts` /
  `__tests__/unit/lib/mahjongDeriveRanks.test.ts`（2026-08-01 の実データで再現）。

### 管理画面の履歴タブ（3種目の過去の点数修正・2026-12-08）
管理 → シーズン（ダーツ／ビリヤード／ポーカー）の「ランキング」タブを「履歴」にした（URL は `/ranking` のまま。麻雀は「ランキング」のまま）。
上が通算ランキング（`GameRankingPanel`）、下が終了した開催日ごとの対戦の記録（`GameHistoryPanel`）。**管理者が1試合ごとに点数を直せる。**
- 処理の本体は `src/lib/adminGameHistory.ts` の1か所。API は `GET/PATCH /api/admin/games/history`。**種目別にコピーしない**
  （種目の差は「修正の当て方と検証 `apply{Darts,Billiards,Poker}Edit`」と「計算関数の呼び分け」だけ）。
- ⚠️ **直す場所は2か所**: ①当日の記録 `{game}DayState/{seasonId}_{eventDate}`（元データ）②その日の**全員ぶん**の
  `scores/{game}-{seasonId}-{eventDate}-{lineUserId}`（通算ランキングと利用者アプリの当日成績の素）。
  片方だけ書くと「記録と合計が合わない」になる。1人だけ書き換えない（ダーツの pt と各種目の当日順位は、他の人の値で変わる）。
- ⚠️ **scores は当日と同じ純関数で作る**（`computeDartsDayScores` / `computeBilliardsDayScores` / `computePokerDayScores`）。**再実装しない。**
  書くフィールドも各 `finish*Day` / `confirmPokerGame` と同じ。`createdAt` は書かず `merge` で保ち、`recordedBy` は `admin:<メール>`、`updatedAt` を足す。
  回帰テストが「直した後の scores ＝ 同じ dayState に本日終了をかけた scores」を3種目で固定している。採点や scores の形を変えたらここも同じになる。
- **終了した日（`finishedAt` あり）だけ**直せる。終了前は 409（当日の画面でGM・ディーラーが直す。両方から書くと食い違う）。
  判定は `isFinishedDay()` の1つだけ（一覧・詳細・修正で共用。別々に書くと「一覧に出るのに直せない」になる）。
  **ポーカーだけ**、`finishedAt` が無くても「過ぎた日（`eventDate < todayJst()`）で確定済みの試合が1つ以上」なら終了とみなす
  （2026-11-26 より前のポーカーには `finishedAt` を書く経路が無かった。その頃の reports はディーラー抜き）。
- ⚠️ **再計算と表示の名簿は「その日の scores が保存されている人」に揃える**（`withFinishRoster()`・計算用のコピーだけ。dayState の participants は書き換えない）。
  終了後に名簿の `paid` が変わると（後から入金確認された等）、当日の純関数はその人も母数に入れ、終了時と違う順位・pt になり scores が増える。
  保存済みの scores が1件も無い日は 409（直す元がない）。
- 直せるのは**値だけ**: ダーツ＝各種目の人（クリケットはチーム）の値か棄権／ビリヤード＝勝者・敗者の入れ替えと敗者の玉数（0〜7）／
  ポーカー＝確定済み試合の各人のチップ（上限は当日と同じ＝初期チップ×その試合でチップを入れた人数）。
  試合の追加・削除、人やチームの増減はしない（キーの有無は `Object.hasOwn` で見る）。ダーツの値の検証は当日の申告と共用（`isValidDartsReportValue`）。
- アクティブシーズンに限らない（過去シーズンも直せるよう、渡された `seasonId` を使う）。`games` コレクションは触らない（終了時に作成済みで、変える値が無い）。
- 監査ログ `score.adminEdited`（実行者・どの試合か・直す前後の値・人ごとの合計の前後。「前」は保存済みの値）。値が変わらない保存は何も書かない。
- 読み取り: 一覧は dayState の `seasonId` 等値1クエリ、詳細は dayState 1件＋scores の `gameId` 等値1クエリ。scores のシーズン全件スキャンを足さない。
- ⚠️ **旧 `/api/admin/scoreboard/scores`（POST/PUT）は使わない。** 呼び出し元ゼロの旧仕様で、`.add()` の自動IDで書くため決定的IDの scores と**二重計上**になり、
  dayState も直さないので記録と合計が食い違う。
- CS の結果には影響しない（CS は別の記録）。直した結果で通算順位が動いても、作成済みCSの優先枠（作成時に固定）は作り直されない。
- 回帰テスト: `__tests__/unit/lib/adminGameHistory.test.ts` / `__tests__/unit/api/adminGamesHistoryRoute.test.ts` / `__tests__/unit/components/gameHistoryPanel.test.tsx`。

### ルール・約款
- `Season.rulesMarkdown` / `Season.termsMarkdown`（Markdown）。シーズンは種目別なので「種目ごと × シーズンごと」になる。
- 管理画面のシーズン編集で入力（`TermsEditor` を再利用）。利用者は「ルール/約款」タブで**閲覧のみ**（同意フローなし）。取得は `GET /api/games/rules?gameCategory=`（ログイン必須）。
- Markdown は `react-markdown` + **`remark-gfm`**（表・取消線・自動リンク）。`remark-gfm` を外すと表が素の `|` で出る。
- 全角記号に挟まれた `**太字**` は CommonMark の仕様で強調にならない（前後に半角スペースを入れて回避）。
- 配色（TILES案・現行）: M1 `#a2125a` / M2 `#1172a5` / M3 `#b48f13`（深いジュエル調。3Dピラミッドと順位リストで一致）。CSメダルは 金`#d8a526` 銀`#b9c0c6` 銅`#c97b3c`。CSS変数 `--eb-league-m1/m2/m3`（globals.css）。
  - ※ 旧表示色（マゼンタ#E4007F / シアン#00A0E9 / イエロー#F5B400）から TILES案DS色へ変更済み。

### 麻雀UI（TILES案・デザインハンドオフ反映）
- **リーグ**: `LeaguePyramid3D.tsx`（Three.js の四角錐スタック・確定版／左固定ゴールドラベル[Noto Serif JP]／自分のアバター浮遊＋「あなた」／spin・sway・off／reduced-motion・WebGL非対応フォールバック／アンマウントでGPU資源dispose）を `LeaguePyramid.tsx` のアイボリー帯ヒーローに配置。直下に M1/M2/M3 順位リスト（YOU強調・順位/戦数/1位/連対率/AVG）。
- **参加/当日の卓/スコア申告**: `MahjongLeagueView.tsx`。参加=日付カード＋参加する/参加中（**卓の中身は見せない**。確定済みはバッジのみ）。当日の卓=緑フェルトボード＋席(東南西北は卓内並び順から付与)・自席強調・持ち点/着順・n/4申告。申告=持ち点＋1〜4着のダイアログ。アクセントはフェルト緑 `#2f7d57`。GM には同じタブに `MahjongGmAssignPanel` が出る。
- **CS**: `MahjongCsView.tsx`（4種目共通）。決勝卓の確定結果から金銀銅の表彰台（王冠・持ち点）＋トーナメント表（`MahjongCsEntrant.seed` でSEED、勝ち上がりを緑強調、決勝はゴールド）。
  新方式（定員つき・手動編成）の表示は下の「麻雀CS（定員つき参加受付＋手動編成）」を参照（上位n名通過・札の空席「勝ち上がり待ち」・S＝シード）。
- いずれも**リーグ仕様・API（standings/entries/tables/report/cs）は不変。UIのみ差し替え**。タブ/シェルも不変。
- アバターは `/api/avatar` プロキシ経由（WebGLのCanvasタイント回避にcrossOrigin必須）。
- 既知の簡略化: 順位リストのアベレージ推移スパークライン（履歴データ無し→省略）／当日の卓のB卓・見学者（`tables?mine=1`は自分の卓のみ→省略）／席順は卓内並び順から割当。

### 麻雀CS（定員つき参加受付＋手動編成・2026-10-08）
毎シーズン人数が変わるため、トーナメントの形を決め打ちにせず GM が管理画面で組む（60〜80人でもコード変更なし）。
設計書: `docs/superpowers/specs/2026-10-08-mahjong-cs-manual-bracket-design.md`（docs/ は git 管理外）。画面の正は Figma `EBU_管理画面` ページ「ゲーム-麻雀-CS」。
4種目共通化（ポーカーへの展開）は 2026-11-09 の仕様書 `docs/superpowers/specs/2026-11-09-games-cs-common-design.html` と下の「CSの共通化とポーカーCS」を参照。
- 流れ: **作成（定員・受付期間）→ 参加受付 → 締切 → 管理者がドラッグで編成 → 確定 → 当日は自己申告で自動勝ち上がり**。
  status は `entry → closed → running → finished`（旧方式の `setup` は閲覧のみ）。新方式の判定は `capacity` があるか（`isManualCs`）。
- 参加資格: **そのシーズンのリーグ戦の卓（`mahjongTables` の completed）に1回以上いた人だけ**（`hasPlayedMahjongLeague`。`memberIds array-contains` の1条件＋メモリで絞る＝複合インデックスなし）。判定は参加表明 POST のときだけ（ポーリングの GET では読まない）。
- 優先枠: 作成時の最新確定編成の M1・M2 を `priorityUserIds` に**固定**。受付中の M3 枠＝定員 − 優先枠の人数。締切時に未表明の優先枠ぶんをキャンセル待ちから先着順に繰り上げ。
  ⚠️ 受付の全操作（表明・取消・定員変更・締切・管理者が外す）は **`rebalanceEntries`（`src/lib/mahjongCsEntry.ts`）を通す**。別の数え方を書かない。定員を減らすと確定M3がキャンセル待ちに戻りうる（画面で人数を警告。通知はしない）。
- 参加者の札（M1/M2/M3 等・4種目共通）は、**管理画面の表示には保存値を使わない**。管理 API（一覧・GET・PATCH）の応答時に今のランキング（麻雀は `computeStandings`、他3種目は scores の順位）から付け直す（`withLiveTiers`・`src/lib/gameCsLeague.ts`。Firestore には書かない。ランキングが読めなければ保存値で応答する）。参加表明・管理者追加で保存する札も同じランキングから。**利用者向け GET には入れない**（ポーリングで毎回シーズン全件を読むことになる）。
  優先枠（`priorityUserIds`）は従来どおり作成時の確定編成（`fetchPriorityUserIds`）。経緯: 2026-12-14 本番で、確定編成（`mahjongLeagueAssignments`）が無いシーズンだったため管理画面の札が全員 M3 になった。
- 締切: cron なし。**締切時刻を過ぎて最初のアクセス**（利用者 GET・管理 GET・管理 PATCH）で閉じる（`ensureCsClosed` / PATCH 内の遅延締切）。PATCH の操作が拒否されても締切は書き、監査 `cs.entryClosed`（actor system）を残す。管理「今すぐ締め切る」もある。締切後は利用者は取り消せない（来られない人は管理者が外す）。
- 日時: 受付期間は**タイムゾーン付き ISO だけ受け付ける**（`isIsoWithOffset`）。開催日は締切の JST 日付以降（作成・変更とも 400）。
- 編成（2026-10-10〜キャンバス方式）: 管理画面のキャンバスに卓カードを置き、**下の卓から上の卓へ矢印**でつなぐ（FigJam 風・下が予選、上が決勝）。卓から出る矢印は1本だけで、その卓の上位 n 名（**卓ごと**に1〜3）が矢印の先へ入る。矢印が入る卓にもシードを直接置ける。
  **下書きの正は図**（`bracket.canvas.tables[]` = `{id,x,y,advanceCount,to,playerIds}`）。**確定時だけ** `canvasToRounds`（`src/lib/mahjongCsCanvas.ts`）で今の「ラウンド＋札」（`{kind:"ticket", fromMatchId, place}`）に変換し、`validateBracket` → `buildRunningRounds` に渡す（当日の進行は不変）。ラウンド名は決勝からの段数で自動（決勝／準決勝／準々決勝／予選・予選n回戦）、卓の記号は左から。編集途中で名前が決まらない間は「卓A/卓B」（`tableLabels`）。
  勝ち抜け人数は `match.advanceCount ?? round.advanceCount`（旧データ互換）。検証・勝ち上がりは `src/lib/mahjongCsBracket.ts`（純関数）。canvas の無い旧下書き（列方式で確定したCSを「編成に戻す」した場合も含む）は移行せず空のキャンバスから始まる。
  UI は `CsBracketBuilder.tsx` + `CsBracketCanvas.tsx`（新ライブラリなし。絶対配置＋SVG矢印＋CSS transform＋Pointer Events。人のドラッグは `useCsBracketDrag.ts`）。**編集はパソコンのみ**（768px 未満は閲覧だけ）。
  卓名は見出しのダブルクリックで変更できる（`name`・20文字まで・空で自動名に戻る・自動名を含めて重複は確定不可）。操作は FigJam 準拠: トラックパッドのピンチ（ctrl+wheel、Safari は gesture イベント）と通常のマウスホイールで拡大縮小、2本指スクロールでパン（判定は `classifyWheel`）。
- 当日: 4人そろった卓だけ申告できる（札の席が埋まるまで 409）。卓が確定すると上位が次の札の席へ入る。管理者の結果修正は、次の卓に申告が入っていたら 409。「編成に戻す」（`/fix` resetBracket）は running/finished → closed（結果は消える）。
- 検証用: 非本番だけ「ダミーで定員まで埋める」（`fillDummies`・本番 404）。
- 検証用（4種目共通）: ダミー投入した大会（`event.demoDummy`）は非本番だけ、実在の人が申告し終えると同卓のダミー（`entries` の `demoDummy`）の結果が入り、卓が確定すると全員ダミーの卓も続けて確定する（`src/lib/gameCs/demoFill.ts`。実在の人の値は変えない・実在の人がいる卓は自動確定しない）。
- ⚠️ **締切後に受付を再開する操作は無い**（closed → entry の遷移なし）。締切を誤って過ぎたら、CSを削除して作り直す。
- ⚠️ 進行中（finished 以外）の新方式CSがあるシーズンでは新しいCSを作れない（409）。利用者・参加表明は「シーズンで最新に作ったCS」だけを見るため。
- ⚠️ **旧方式（`capacity` なし）の `setup` のCSは参加表明も自動生成もされない**（閲覧のみ）。本番へ出す前に、開催前の旧方式CSが残っていないか確かめ、残っていれば新方式で作り直して利用者に再表明を案内する。
  旧方式のCSも管理画面から**削除だけ**はできる（2026-11-09。日付が重なって利用者が迷うため。編成に戻す等の操作は出さない）。CS のデータは `mahjongCsEvents` の1件に収まるので削除で他に残るものは無い。
- **管理者が参加者を追加できる**（2026-11-23・`PATCH` の `{ action: "addEntry", lineUserId }`・種目共通の `src/lib/gameCs/admin.ts` に1か所）。
  参加者一覧（`CsParticipantList`）の「＋ 参加者を追加」から、アプリ利用者（`authorizedUsers` の active かつ LINE 連携済み・ゲスト含む）を**参加確定**として足す。
  - ⚠️ **意図的に見ないもの**: 受付期間（開始前／締切後）・参加資格（リーグ戦に出た人だけ）。例外対応なので管理者の判断で押し切れる。
  - ⚠️ **定員は守る**（定員を超えるとトーナメントが作れなくなるため・ユーザー指示）。追加は「`enteredAt: now` の entry を足して `rebalanceEntries`」で、
    本人が確定にならない／確定していた人が1人でもキャンセル待ちに落ちるなら **409「定員に達しているため追加できません」**で何も書かない。
    空きの数え方は `rebalanceEntries` と同じ（受付中は未表明の優先枠の席も埋まっている扱い。締切後は確定者数）。画面も同じ判定を候補ごとに行う（`canAdd`）: 一般枠が満員なら「定員に達しています」と出し、受付中に未表明の優先枠がいるときだけ開けて、その本人（「優先枠」と表示）だけ押せる。
    キャンセル待ちの人は追加できない（空きが無いということ＝409）。既に確定の人は何も書かず 200（印も監査も付けない）。満員で足したいときは、先に定員を増やすか誰かを外す。
  - entry の `adminAdded: true` は**表示用の印だけ**（一覧で「参加確定（管理者追加）」）。`rebalanceEntries` は特別扱いしない＝定員に普通に数える。
  - できるのは `entry` と `closed` だけ。`running` / `finished` は 409（「編成に戻す」をしてから）。`closed` ではシードを保って entrants を作り直し、編成の下書き（`bracket`）は触らない＝未配置の人として編成画面に出る。
  - 名前・アイコン・段・順位は**サーバーが解決**する（参加表明と同じ `resolveProfile`・`leagueStanding`。クライアントの値は使わない。`users` に名前が無い人は `authorizedUsers` の名前）。見つからない・無効な利用者は 404。
  - 外すのは今までどおり「外す」（`removeEntry`）。監査ログは `cs.entryAdded`（実行者・lineUserId・phase・前の状態。phase は遅延締切を適用したあとの状態）。
  - 回帰テスト: `__tests__/unit/lib/gameCsAdminAdded.test.ts`、`__tests__/unit/api/adminGameCsAddEntry.test.ts`、`__tests__/unit/components/gameCsAddEntry.test.tsx`。
- LINE 通知なし。参加費なし。対象は麻雀・ポーカー・ダーツ・ビリヤードの4種目（下の節）。
- 回帰テスト: `__tests__/unit/lib/{mahjongCsEntry,mahjongCsBracket,mahjongCsCanvas}.test.ts`、
  `__tests__/unit/api/{mahjongCsEntryRoute,mahjongCsMatchRoute,adminMahjongCsRoute}.test.ts`、
  `__tests__/unit/components/{mahjongCsBracketBuilder,mahjongCsBracketCanvas,mahjongCsView,mahjongCsAdmin}.test.tsx`。

### CSの共通化とポーカーCS（2026-11-09）・ダーツCS／ビリヤードCS（2026-11-23）
麻雀CS（上の節）の仕組みを種目共通にし、ポーカーも**定員つき参加受付＋キャンバス手動編成**にした。流れ・status・締切の扱いは麻雀と同じ。
仕様書: `docs/superpowers/specs/2026-11-09-games-cs-common-design.html`（docs/ は git 管理外）。
- **種目差は `src/lib/gameCsRules.ts` のルール表（`CS_RULES`）だけ**: 席数（`minSeats`/`maxSeats`）・通過上限（`maxAdvance`＋`maxAdvanceFor()`）・段の名前・申告の呼び名（`scoreLabel`/`tiebreakLabel`）・画面の単位と申告欄の見出し（`unit`/`reportLabel`）・決勝で `podium` を書くか（`writesPodium`）・敗者の矢印を引けるか（`loserArrow`）・申告の形（`report: "winner"`。この2つは任意でビリヤードだけが書く）。
  API の本体は `src/lib/gameCs/`（`publicCs`＝利用者GET・`entry`＝参加表明・`admin`＝作成/変更/締切/編成/削除・`fix`＝編成に戻す/結果修正・`scoreMatch`＝点数申告・`winnerMatch`＝勝者申告）。
  `/api/{mahjong,poker,darts,billiards}/cs/**` と `/api/admin/{mahjong,poker,darts,billiards}/cs/**` はルール表を渡すだけの薄い窓口。**種目ごとにコピーしない。**
  画面も共通（利用者 `MahjongCsView`・管理 `GameCsAdminPage`＋`CsBracket*`。名前は麻雀のまま）。管理はページがルール表を渡し、利用者ビューは `game` から `CS_RULES` を引く。
  参加資格・本人の段と順位・優先枠を種目ごとに求めるのは `src/lib/gameCsLeague.ts`（`hasPlayedLeague`/`leagueStanding`/`fetchPriorityUserIds`・サーバー専用）。
- 純関数 `src/lib/mahjongCs{Entry,Bracket,Canvas}.ts` は種目共通（名前は麻雀のまま。テストが今のパスを読むため）。`Entry` は種目に依存しない。`Bracket`/`Canvas` は `rules` を省略すると麻雀の動き。
- **ポーカーの固有仕様**:
  - 1卓 2〜8名（2026-12-08 に 6→8。8人卓は管理画面の卓カードが席数ぶん伸びる＝`cardHeight(maxSeats)`）。通過上限は `min(3, 卓の人数−1)`（決勝だけ `min(3, 卓の人数)`）。
  - 参加資格＝そのシーズンの `scores` が1件以上（`seasonId`＋`lineUserId` の等値2条件。参加表明 POST のときだけ読む。ポーリングの GET では読まない）。
  - 優先枠＝**作成時の通算順位 1〜8 位（P1・P2）を `priorityUserIds` に固定**。通算順位の並べ方（通算チップ→1位回数→参加日数→名前）は `src/lib/seasonRanking.ts` の `rankSeasonScores(docs, game)` の1か所（ポーカー・ダーツの順位表 API と CS で共用。2か所に書かない。`rankPokerSeason` はその別名）。
  - 申告は各自の終了時チップ（`MahjongCsMatchPlayer.points` に入れる・0〜1,000,000 の整数）。全員そろったら確定。送る前に画面内で確認を1回はさむ（`confirm()` は LINE で使わない）。
    申告に `expectedStatus`（`reporting`/`tiebreak`）を任意で付け、卓の状態が変わっていれば 409 → シートを閉じて取り直す（開いている間に追加勝負へ変わった値を終了時の値として保存しない）。
  - 決勝の確定で `podium{gold,silver,bronze}`＋`championId` を書く。管理者の結果修正（`editMatch`）も点数＋必要なら追加ハンドを入れ、通過の境目が同点のままなら 400（確定させない）。管理画面で入れられる追加ハンドは**1回分**（2回目以降は利用者の申告）。
- **同点の追加勝負（ユーザー決定 2026-11-09）**: 判定は `src/lib/gameCsMatch.ts`（`cutsFor`/`evaluateScoreMatch`/`withTiebreak`/`podiumOf`・純関数）。
  - 決勝以外: 上位 n 名通過の卓で **n 位と n+1 位をまたぐ同点だけ**。通過する人どうし・通過しない人どうしの同点は追加勝負しない。
  - 決勝: 1-2・2-3・3-4 位の境目をまたぐ同点すべて（金銀銅を決める）。
  - 追加ハンドの値は `tiebreakPoints[回−1]`。また同点ならその人たちだけ次の回を入れ直す（他の人の値は動かさない）。
- **CS当日の進行（2026-12-08・参加者の操作だけで最後まで進める）**
  - **欠席（4種目共通）**: 申告と同じ PATCH に `{ action: "absent", targetUserId | targetIndex, absent: true|false }`。画面は他人の lineUserId を持たないので**卓の中の並び位置（`targetIndex`）**で送る。
    判定は `markAbsent`（`src/lib/gameCsMatch.ts`・純関数）。欠席にできるのは**未申告の人だけ**（申告済みは 409）。点数の種目（麻雀・ポーカー・ダーツ）は**押す人が申告済み**であること。ビリヤードは未申告でも押せ、**その時点で押した人の勝ちで確定**する。
    - 欠席者は `players[].absent`＋`absentBy`（押した人。持ち越しは `"carried"`）。**その卓で最下位**（出席者の後ろに席順）で、値が無くても確定を妨げない。麻雀は欠席者がいる卓の**合計10万点を確かめない**。
    - 通過人数より出席者が少ないと、欠席者が**欠席のまま次の卓へ進む**（次の卓でも欠席）。席がそろって**全員欠席になった卓は申告なしで確定**し、その先へ続けて流す（`applyCompletedMatch` のキュー。行き先は必ず後ろのラウンドなので終わる）。
      ⚠️ `applyCompletedMatch` は行き先の `players` を毎回作り直すので、持ち越しの欠席は**札の出どころの卓から引き直している**。ここを消すと、あとから席が埋まったときに欠席が消える。
    - **確定前の卓**: 欠席にされた本人が自分の結果を申告すれば欠席は外れる。持ち点の無い人は持ち点（卓が追加勝負中でも持ち点として入り、**卓の全員の追加勝負をやり直す**＝`rejoin`）、
      追加勝負の値を出さずに欠席にされた人（持ち点あり）は**今の回の追加勝負の値**（持ち点は書き直せない。公開DTOは本人を出席扱いで判定して `tiebreakMine` 等を返す）。
      **本人が「自分の欠席を取り消す」だけの操作は無い**（409）。同卓の別の人は「取り消す」で外せるが、**追加勝負（麻雀は着順選び）の途中は取り消せない**（409。外せると、出ている追加勝負の値を残したまま持ち点を書き直せる）。
      持ち点を書き直したら、その人の `tiebreakPoints` は消す（`withPoints`）。卓が申告待ちに戻ったら全員ぶん消す（`evaluateScoreMatch`）。
    - **追加勝負の値を出していない人も欠席にできる**（ユーザー決定）: 卓が `tiebreak` のとき、今の回の値を出していない人を、**同じ同点の組で今の回を出し終えた人だけ**が欠席にできる
      （`sameTieGroup`＝評価結果で回番号と順位が同じ人。**組の外の人は押せない**）。欠席者は**同点の組の中で最下位**（持ち点はそのまま。通過圏なら欠席のまま勝ち上がり、決勝なら順位は残るが表彰は null）。
      画面は公開DTOの `players[].tiebreakPending`（**見ている人と同じ組で**今の回を出していない人の印・真偽値だけ）で「欠席にする」を出す。
    - ⚠️ **欠席から戻った人は、その卓でほかの人を欠席にできない**（`match.returnedIds`。確定前に申告で戻った人）。戻ってすぐ相手を欠席にして結果を入れ替える手を塞ぐ。
    - ⚠️ **承認でやり直した卓では、欠席にできるのは戻った人（申請者）だけで、押せるのは承認した人だけ**（`match.redoApproved = { lineUserId, by }`。それ以外の欠席操作は 409。管理者が `editMatch` で直すまで、その卓にずっと残る）。
      承認していない同点の人が、承認した人と戻った人を欠席にして通過を奪う手を塞ぐ（2026-12-08 レビューで再現）。戻った人が値を出さずに帰ったら、承認した人が欠席に戻して卓を進められる。
      戻った人以外の同点の人が値を出さずに帰ったら、利用者は誰も欠席にできない。**その場合は管理者が欠席のまま確定する**（`editMatch` の `absentUserIds`）。
      公開DTOの `tiebreakPending` も同じ条件（承認した人に、戻った人のぶんだけ付ける）。
    - ⚠️ **戻る人の値を入れるとき、捨てる追加勝負の値は「その人と同じ持ち点の組」だけ**（`rejoin`）。ほかの組の決着（追加勝負・麻雀で選んだ着順）は残す。全員ぶん捨てると、決着済みの同点を開き直して着順を取り直せる（2026-12-08 レビューで再現）。
    - **確定済みの卓のやり直し＝申請と承認**（ユーザー決定・2026-12-08。**1人の入力だけで確定済みの結果を動かさない**。以前の「本人の申告で即やり直し」は抜け道があったので廃止）。
      実体は `applyRedo`（`src/lib/gameCs/absent.ts`）の1箇所で、3つの申告ルートが同じ PATCH の `action` で呼ぶ（**コピーしない**）:
      - `redoRequest`（申請）: 欠席で確定した卓の、欠席にされた本人だけ。**`absentBy === "admin"` の人は不可**（carried は可）。承認できる人がいない卓も不可。
        **麻雀は、ほかの3人の持ち点がそろっている卓では合わせて10万点になる値だけ**受け付ける（409。ほかにも持ち点の無い欠席者がいる卓は確かめられないので見ない）。
        自分の結果を添える（点数の種目・麻雀は `points`、ビリヤードは `winner: "me" | "opponent"`。追加勝負の値を出さずに欠席にされた人は持ち点が残っているので値なし）。
        `match.redoRequest = { lineUserId, points? | claim?, requestedAt }` を書くだけで、**卓・勝ち上がり・優勝・表彰は動かさない**。卓に1件（本人は出し直せる）。
      - `redoWithdraw`（本人の取り下げ）・`redoReject`（却下）: 申請を消すだけ。
      - **承認・却下できる人は `redoApprovers`**（ユーザー決定・2026-12-08。申請時・承認時・公開DTOで同じ関数）: 申請の値を入れた結果を先に計算し（`evaluateCsMatch` の純関数。読み取りは増やさない）、
        **勝ち上がりから外れる人（境目の同点で外れうる人も含む。決勝は表彰の順位が下がる人）がいれば、その人たちだけ**。複数いれば**全員の承認**が要る
        （途中の承認は `redoRequest.approvedBy` に残すだけで卓は動かない。1人でも却下すれば申請は消える）。外れる人がいなければ、欠席でない同卓者の誰か1人。ビリヤードは相手。
        **欠席の人は外れる人に数えない**（予選を欠席のまま通過している人・決勝で表彰に載らない人。承認を求められないため）。
      - `redoApprove`（承認）: 条件をトランザクション内で確かめ直してから、卓を申告待ちに戻して次の卓へ入れた人を席から外し（`reopenMatch`）、
        申請者の欠席を外して値を入れ、評価し直す。確定すれば通常どおり勝ち上がりを流し、同点なら追加勝負へ戻る。ビリヤードは「来ていたこと」の承認で、申請者の申告だけ入った通常の2人申告に戻る（勝敗への同意ではない）。
        終了していた大会の卓が未確定に戻ったら `running` に戻し、`championId`・`podium` を null にする。
      - 承認・却下には、画面で見ていた申請の `requestedAt` を付ける（不一致は 409。確認している間に差し替えられた値を承認させない）。
      - 条件は `redoRequestBlocked` / `absenteeRedoBlocked`: 行き先のある卓は**次の卓に誰も申告していない間**（409「次の卓が始まっているため直せません。管理者に連絡してください」）。
        行き先の無い卓（決勝・ビリヤードの3位決定戦）は**開催日の当日中（JST）まで**（`todayJst() > eventDate` なら 409「開催日を過ぎたため直せません。管理者に連絡してください」）。
      - 公開DTO: 本人に `canRedo`（申請できる）、本人と承認できる人（`redoApprovers`）に `redoRequest`（`mine`・表示名・値・`requestedAt`、承認する人には自分が承認済みかの `approved`。lineUserId は出さない）。承認できなくなった申請は画面に出さない（doc には残る。管理画面に「欠席の申請中」と出る）。
        画面は本人に「来ていたことを申請する」、同卓者に申請のお知らせと「承認」「却下」（確認つき）。
      - 監査ログ `cs.absentRedoRequested`（取り下げは `meta.withdrawn`）/ `cs.absentRedoApproved` / `cs.absentRedoRejected`（actor＝操作した人・target＝申請者・meta に申請の値）。
      - ⚠️ **申請の承認待ちの間は、その卓から勝ち上がる先の卓の申告を止める**（2026-12-13。先に次の卓へ結果が入ると申請を承認できなくなり、黙って通らなくなっていたため）。
        判定は `waitingUpstreamRedo`（`src/lib/gameCs/absent.ts`）の1箇所で、3つの申告ルートが通常申告・追加勝負の前に呼ぶ（409 `WAITING_UPSTREAM_REDO`「前の卓で「来ていた」の申請を確認中です…」）。
        見るのは札の出どころ（直前の卓）の `redoRequest` だけで、**もう承認できない申請（`absenteeRedoBlocked` が真）は数えない**（数えると取り下げも却下もできないまま次の卓が止まり続ける）。
        redo 系の操作と欠席の取り消しは止めない。麻雀・点数の種目の「欠席にする」は自分の申告が先に要るので届かない。**ビリヤードの「欠席にする」はその場で卓が確定するので止める**。
        公開DTOは未確定の卓に真偽値 `waitingUpstreamRedo` だけ（誰の申請かは出さない）。画面はその卓の申告ボタンを止めて案内を出す（席待ちの案内があるときはそちらを優先）。
        解除は承認・却下・取り下げ、または管理者の `editMatch`。**却下された人は同じ卓に申請し直せない**（申請→却下を繰り返して次の卓を止め続ける手を塞ぐ。取り下げは出し直せる）。
    - **管理者**: `editMatch` で結果を入れた人の欠席は外れる。`absentUserIds` を付けると、その人たちは値なし・欠席のまま確定する（`absentBy: "admin"`。麻雀は合計を見ない。ビリヤードは欠席でない方が勝者・両者欠席も可）。
      管理画面は欠席の人に「誰が欠席にしたか」（同卓の人の名前・前の卓から持ち越し・管理者）を出す。利用者向けDTOには出さない。
      `editMatch` はその卓の `redoRequest`・`returnedIds`・`redoApproved` を消す（管理者の入力を正とする）。
      ⚠️ **全員欠席で自動確定した卓の手前の卓は、管理者も直せない**（自動確定した卓を「結果が入っている」とみなすため 409）。直すには「編成に戻す」しかない（記録済みの結果は消える）。
    - **優勝・表彰に欠席者は入れない**（`championId` なし・`podium` の該当は null）。表彰は「いま申告した卓」ではなく**決勝卓から**出す（欠席の連鎖で予選の操作から大会が終わることがある）。
      画面の表彰台は、存在する順位（決勝卓の人数・ビリヤードは3位決定戦があれば3）の枠を残し、欠席で空いた位置に「該当なし」と出す（ユーザー決定・2026-12-13）。
      表彰が出たとき、入賞した本人には表彰台の上に「優勝おめでとうございます／2位でした／3位でした」のカードを出す（`isMe` で判定。ビリヤードの3位は3位決定戦の勝者）。
    - 監査ログ `cs.playerAbsent` / `cs.playerAbsentCleared`（actor＝押した人の lineUserId・`src/lib/gameCs/absent.ts`。本人が申告して欠席を外したときも actor＝本人で残す）。公開DTOは `absent: true` だけ返す（`absentBy` は返さない）。
  - **麻雀（新方式）の着順は自動**: 申告は持ち点だけ（送られた `rank` は無視）。全員そろったら高い順に着順を付ける（`evaluateMahjongMatch`）。
    4人全員が申告して合計が100,000点でなければ確定せず、合計を `totalMismatch` で卓の全員に見せる。
    同点があれば卓は `tiebreak` になり、**同点の人だけが同点の中での着順を選ぶ**（`{ tieRank, tiebreakRound }`。選べる着順は `tieRankOptions`）。
    選んだ着順の集合が選べる着順と一致しなければ（重なり・抜け）、**同点の全員が**次の回で選び直す（`rankConflict`。番号を詰めない）。判定はポーカー・ダーツの追加勝負と同じ `evaluateScoreMatch`（`pickRank`＝小さいほうが上）。
  - **追加勝負の回番号**: 追加ハンド・追加スロー・麻雀の着順選びは `tiebreakRound`（1始まり・必須）を付けて送る。今の回と違えば 409「画面が古くなっています。更新してください」（古い画面の値が次の回に入るのを防ぐ）。
  - 「申告を修正」は前回の値をシートに入れて開く（追加勝負は今の回の値 `tiebreakValue`）。開催日は「開催日 12月20日（土）」の形で出す。申告は開催日より前でもできる（日付では止めない）。
  - **ゲーム画面の「今日はCS → 開く」**（2026-12-13）: `/games`（`GamesHub`）の最上部に、今日（JST）が自分の確定参加（キャンセル待ちは除く）CSの開催日で、終了していない種目ごとにカードを出す。
    「開く」はその種目の下タブを `cs` にして開く（`rememberGameSubTab`。すでにその種目のCSを開いていれば何もしない）。決済戻りのクエリがある間は出さない。
    材料は4種目の `GET /api/{game}/cs`。⚠️ **`swr:cs-today`（種目と開催日だけ）に10分キャッシュ**し、その間は取り直さない（1つでも取得に失敗したら保存しない）。終了・繰り上がりの反映は最大10分遅れる。
  - 回帰テスト: `__tests__/unit/api/{csFullTournament,csMahjongAutoRank}.test.ts`、`__tests__/unit/lib/{csAbsentBracket,gameCsMatch,csUpstreamRedo}.test.ts`、`__tests__/unit/components/{csAbsentView,csMahjongReportView,csDayNotices,gamesTabMemory}.test.tsx`。
- **麻雀の GET `/api/mahjong/cs` のレスポンスは `podium: null`・卓ごとの `tiebreakMine: false`・`Cache-Control: no-store` を足しただけ**（既存の項目と文言は不変）。URL・Firestore のデータの形・当日の動きは変えていない（`podium` を書かない。申告は `/api/mahjong/cs/match` で、`scoreMatch` は使わない）。
  ※ 2026-12-08 から新方式の麻雀は着順を自動で付け、同点の人が選んだ着順を `tiebreakPoints` に持つ（下の「CS当日の進行」）。旧方式（`capacity` なし）は持ち点＋着順のまま。
- 申告の応答（`scoreMatch`）は `{ success, status, eventStatus }` だけ。**同卓者の lineUserId（`tiebreakIds`・`championId`）を利用者に返さない**（画面は `res.ok` と `status` しか見ない）。
- 利用者の `DELETE /api/{game}/cs/entry` で旧形式（`capacity` なし）の `entrants` から自分を消せるのは麻雀だけ。ポーカーの旧形式は 409「旧形式のCSは変更できません」。
- キャンバスの通過人数「＋」の上限は `maxAdvanceFor(rules, その卓に入る人数, 決勝か)`（入る人数＝置いた人数＋矢印で入る人数。確定できる最少人数 `minSeats` を下限にするので、人を置く前でも 0 にならず、麻雀は人数に関係なく 3 のまま）。
  `validateBracket` の文言は決勝だけ「勝ち抜け人数は卓の人数以下にしてください」、決勝以外は「卓の人数より少なくしてください」（麻雀の4人卓は上限3なのでどちらも出ない）。
- 利用者ビューで 409（卓の状態が変わった）のあとシートを閉じて出すエラー文は、15秒ポーリングや画面復帰の取り直しが成功したら消す（シートが開いている間のエラー文はそのまま）。
- シーズン削除（`DELETE /api/admin/scoreboard/seasons/[seasonId]`）の `SEASON_LINKED_COLLECTIONS` に `pokerCsEvents` を含める（`mahjongCsEvents` と同じ並び）。
- **旧形式（`capacity` なし）のポーカーCSは見るだけ＋削除だけ**（編成に戻す・結果修正は 409）。旧来の自動生成・`PATCH /api/poker/cs/report`・`src/lib/pokerCs.ts`・`pokerCsServer.ts` は削除済み。旧形式の点数は `chips` にあるので表示だけ補う（`legacyPoints()`・`src/lib/gameCsMatch.ts`。ダーツの `score` も同じ関数）。
- ⚠️ **本番に出す前**: 本番の `pokerCsEvents` に旧形式のCSが残っていないか確かめる。**進行中（`running`）のものがあれば、旧申告ルートが無くなったので申告できない＝出す時期をずらす。** 開催前（`setup`）の旧形式は管理画面から削除し、必要なら新方式で作り直して利用者に再表明を案内する。
- **ダーツCS（2026-11-23・ポーカーと同じ土台に載せた）**: ルール表 `DARTS_CS_RULES` の1行と薄い窓口だけ。固有の処理は書いていない。
  - 1卓 **2〜4名**（5名の卓は保存も確定も 400）。通過上限はポーカーと同じ `maxAdvanceFor`。段は D1（1〜4位）・D2（5〜8位）・D3。
    段の決め方は `dartsTierForRank`（`src/types/darts.ts`。順位表 API と共用）。
  - 参加資格＝そのシーズンの `scores` が1件以上。優先枠＝作成時の通算1〜8位（D1・D2）を固定。並べ方は順位表 API と同じ `rankSeasonScores(docs, "darts")`（通算pt→1位回数→出場数→名前）。
  - 申告は**カウントアップの点数**（`points`・0〜1,000,000 の整数。上限はポーカーと共通）を `PATCH /api/darts/cs/match` へ。全員そろったら確定。
    同点は**追加スロー**（`tiebreakPoints`）。範囲はポーカーと同じ（決勝以外は通過の境目だけ・決勝は金銀銅の境目すべて）。決勝の確定で `podium`＋`championId`。
  - 画面の文言はルール表から: 申告欄「カウントアップの点数」（`reportLabel`）・単位「点」（`unit`）。**`scoreLabel`（「点数」）を単位として使わない**（「1,180点数」になる）。
  - **旧形式（`capacity` なし）のダーツCSは見るだけ＋削除だけ**（参加表明・取消・申告・編成に戻す・結果修正は 409）。旧来の自動生成（`ensureDartsCsStarted`）・
    `PATCH /api/darts/cs/report`・`src/lib/dartsCs.ts`・`dartsCsServer.ts`・`DartsCsView`・`DartsCsAdmin`・`DartsCs*` 型は削除済み。旧形式の点数は `score` にあるので表示だけ `legacyPoints()` で補う。
  - 検証用ダミー投入（`src/dev-only/dartsDemoSeed.ts`）は CS を作らない。管理画面のCSタブで作り、「ダミーで定員まで埋める」で検証する。
  - ⚠️ **本番に出す前**: 本番の `dartsCsEvents` に旧形式のCSが残っていないか確かめる。**進行中（`running`）のものがあれば、旧申告ルートが無くなったので申告できない＝出す時期をずらす。**
    開催前（`setup`）の旧形式は管理画面から削除し、必要なら新方式で作り直して利用者に再表明を案内する（旧形式で表明済みの人は引き継がれない）。
  - シーズン削除の `SEASON_LINKED_COLLECTIONS` に `dartsCsEvents` を含める（ルール表の全種目が入っていることを `seasonDeleteCsCollections.test.ts` が確かめる）。
- **ビリヤードCS（2026-11-23・同じ土台に載せた）**: ルール表 `BILLIARDS_CS_RULES`（2人卓固定・通過は勝者1名・B1〜B3・`loserArrow`・`report: "winner"`）と薄い窓口。
  ビリヤードだけの差は **敗者の矢印（3位決定戦）** と **2人の申告の一致で確定** の2つで、どちらもルール表の設定で切り替える（他3種目は今までどおり）。
  - 参加資格＝そのシーズンの `scores` が1件以上（**0点の人も含む**。負けて落とした玉が0個だと正当に0点になる）。優先枠＝作成時の通算1〜8位（B1・B2）を固定。
    並べ方は順位表 API と同じ `rankSeasonScores(docs, "billiards")`（ビリヤードの順位表 API もこの関数で並べる）。
  - **敗者の矢印**: キャンバスの卓の `loserTo`（任意。矢印が無い卓には書かない）。引けるのは `rules.loserArrow` の種目だけで、他種目の編成に `loserTo` があれば保存 400・確定エラー。
    引けるのは **準決勝＝勝者の矢印が決勝（矢印の出ていない卓）へ入る卓** からだけ（`connectLoser` と確定時の `canvasToRounds` の両方で見る。準々決勝などからは不可）。
    行き先は **3位決定戦＝矢印が出ておらず、勝者の矢印が入らない卓** に限る（自分・存在しない卓・勝者と同じ卓・終端の卓からは不可）。
    終端の卓は「決勝がちょうど1つ＋3位決定戦が0か1つ」。確定時の変換（`canvasToRounds`）で、3位決定戦を **決勝の直前の独立ラウンド**（`type: "third"`・「3位決定戦」）にし、
    敗者の席は `{kind:"ticket", fromMatchId, place: 2}` の札にする（勝ち上がりの処理は札のままで増やさない）。
    ⚠️ `isBracketCanvas`・`normalizeCanvas`（`gameCs/admin.ts`）と `incomingCount`・`fillEmptySeats`・`removeTable` は `loserTo` を扱う。卓の項目を足すときはこの5か所を見る（保存時に黙って消える）。
  - **ラウンドの並び**: 3位決定戦が決勝の前に挟まるので、ビリヤードだけ札は「前のどれかのラウンド」から置ける（`validateBracket`。
    ビリヤードの確定エラーは札を「◯◯卓 勝者／敗者」で呼び、「札は前のラウンドの卓から置いてください」と出す。他3種目の文言は「◯位」「直前のラウンド」のまま）。`applyCompletedMatch` は行き先を後ろのラウンドすべてから探す。
    **終了は決勝と3位決定戦の両方が確定したとき**（決勝だけ先に確定しても `running` のまま。3位決定戦の申告を締め出さないため）。
    ⚠️ 優勝・表彰は「いま確定した卓」ではなく **決勝の卓と rounds 全体**から出す（3位決定戦が最後に確定すると、その勝者が優勝になってしまう）。`winnerPodium(rounds)`＝決勝の勝者が金・敗者が銀・3位決定戦の勝者が銅（無ければ null）。
  - **申告**: `PATCH /api/billiards/cs/match` に `{ matchId, winnerId }` または `{ matchId, winner: "me" | "opponent" }`。
    画面は相手の lineUserId を持たない（公開DTOが落としている）ので `winner` で送り、サーバーが解決する。申告は `match.claims[申告者] = 勝者`。
    片方だけ→`reporting`（相手待ち）／一致→`completed`（勝者 `points:1`・`rank:1`、敗者 `0`・`2` を入れて既存の勝ち上がりへ）／食い違い→**`disputed`（確認待ち・卓が止まる）**。
    確定までは出し直せる（`disputed` からでも。一致すればそのまま確定）。確定後・2人そろっていない卓は 409。判定は純関数 `src/lib/gameCsWinnerMatch.ts`。
  - **管理者の確定**: `/fix` の `editMatch` に `{ matchId, winnerId }`。`disputed`・`reporting` の卓を確定でき、確定済みの入れ替えもできる（食い違っていた `claims` は消す）。
    次の卓に結果が入っていたら 409。⚠️ ビリヤードは確定まで `points` が空なので、**次の卓の `claims` が1件でもあれば「結果が入っている」とみなす**（`applyCompletedMatch`）。
  - 公開DTO: ビリヤードだけ卓に `myClaim`（`me`/`opponent`/null）・`loserAdvances`（敗者が3位決定戦へ進む卓か）、選手に `claimed` を足し、空席の札を「◯◯卓 勝者／敗者」で呼ぶ。**相手が誰を勝者にしたか・lineUserId は返さない。** 他3種目の応答にはキーを足さない。
  - 画面: 申告は「勝ったのは？」に自分・相手のボタン（確認あり）。相手待ち「申告済み・相手の申告待ち」、食い違い「申告が食い違っています。2人で確かめて、どちらかが出し直してください」＋「申告を出し直す」（自分の申告は「あなたの申告: 自分の勝ち／相手の勝ち」と出す）。
    確定した卓は **勝／敗** で出す（内部の `points` 1・0 を「1点」「決勝 1点」と出さない）。準決勝は「勝者が決勝へ」（`nextRoundOf` が 3位決定戦を飛ばす）、3位決定戦は「勝者が3位」。準決勝の敗者の行は確定後「3位決定戦へ」。
    ⚠️ 表彰台は **決勝と3位決定戦の両方が確定してから**出す（決勝だけ先に確定しても出さない。銅が決まる前に表彰しない。3位決定戦の無い種目は決勝の確定だけ＝今までどおり）。
    管理は食い違いの卓を「確認待ち」（赤）で出し、結果入力は勝者を選ぶ形。キャンバスは卓の右寄りの持ち手から点線の矢印（選択のキーは `loser:卓id`。勝者の矢印とは別に選んで消せる）。
  - **旧形式（`capacity` なし）のビリヤードCSは見るだけ＋削除だけ**。旧来の自動生成（`ensureBilliardsCsStarted`）・`PATCH /api/billiards/cs/report`・`src/lib/billiardsCs.ts`・`billiardsCsServer.ts`・
    `BilliardsCsView`・`BilliardsCsAdmin`・`BilliardsCs*` 型は削除済み。旧形式は結果が `won`（`rank` はリーグのシード順位）・表彰が `championId`/`runnerUpId`/`thirdId` にあるので、表示だけ補う（`legacyWinRank()`・`toPublicCs`）。
  - 検証用ダミー投入（`src/dev-only/billiardsDemoSeed.ts`）は CS を作らない。デモの自動進行（`auto`）は席順の先頭を勝者にする。
  - ⚠️ **本番に出す前**: 本番の `billiardsCsEvents` に旧形式のCSが残っていないか確かめる。**進行中（`running`）のものがあれば、旧申告ルートが無くなったので申告できない＝出す時期をずらす。**
    開催前（`setup`）の旧形式は管理画面から削除し、必要なら新方式で作り直して利用者に再表明を案内する（旧形式で表明済みの人は引き継がれない）。
- 回帰テスト: `__tests__/unit/lib/{gameCsRules,gameCsBracketPoker,gameCsMatch,gameCsLeague,pokerStandings}.test.ts`、
  `__tests__/unit/api/{pokerCsEntryRoute,pokerCsMatchRoute,adminPokerCsRoute}.test.ts`、
  `__tests__/unit/components/{pokerCsAdmin,pokerCsView,pokerCsBracketCanvas}.test.tsx`。
  ダーツ: `__tests__/unit/lib/{dartsCsRules,dartsCsLeague,seasonRanking,seasonDeleteCsCollections}.test.ts`、
  `__tests__/unit/api/{dartsCsEntryRoute,dartsCsMatchRoute,adminDartsCsRoute}.test.ts`、`__tests__/unit/components/{dartsCsView,dartsCsAdmin}.test.tsx`。
  ビリヤード: `__tests__/unit/lib/{billiardsCsRules,billiardsCsLeague,billiardsCsCanvas,billiardsCsWinnerMatch}.test.ts`、
  `__tests__/unit/api/{billiardsCsEntryRoute,billiardsCsMatchRoute,adminBilliardsCsRoute,adminBilliardsCsBracket,adminBilliardsCsFix}.test.ts`、
  `__tests__/unit/components/{billiardsCsView,billiardsCsAdmin,billiardsCsBracketCanvas}.test.tsx`。
  **麻雀CSのテストは1行も変えずに通すこと**
  （`git diff --name-status ffa4e4e -- '__tests__/unit/lib/mahjongCs*' '__tests__/unit/api/mahjongCs*' '__tests__/unit/api/adminMahjongCs*' '__tests__/unit/components/mahjongCs*'` が空）。


## トレーラー予約時の決済について

### 施設ごとのSquare設定（2026-07-24・管理画面）
- 管理画面の施設編集は「予約時にSquare決済を必須にする」チェックに一元化: ON → 決済額（必須）＋Squareアクセストークン/ロケーションID/環境（本番・サンドボックス）を設定。OFF保存で `paymentAmount=0`（決済フロー無効）。旧 `hourlyRate`（時間単価）はUI廃止。
- **Square認証情報は超機密**。`facilitySecrets/{facilityId}`（サーバー専用コレクション）に AES-256-GCM で暗号化保存（鍵は環境変数 `FACILITY_SECRETS_KEY`＝32バイト・base64/hex。未設定だと保存不可の明示エラー）。facilities ドキュメント・APIレスポンス・ログには絶対に出さない（管理画面の表示はロケーションID下4桁のみ・空欄=変更しない・削除は明示チェック）。
- 決済リンク生成/照合（`reservations/pending`・`complete`）は `getFacilitySquareCredentials()` の施設別認証情報を優先し、未登録なら従来の環境変数 `SQUARE_*` にフォールバック。
- 公開 `/api/facilities` は calendarId に加え `switchBotDeviceId` も除外して返す。
- Squareの決済URLをボタンで配置（Portal）。
  -　トレーラー選択→日付選択で「決済する」ボタンが表示
  - 指定したSquareの決済URLへ遷移
  - Squareにて決済完了→リダイレクトURLで予約完了画面へ遷移。
- 金額は2万円

### トレーラー / SwitchBot の状況（2026-07-30 実機検証済み）
- 現地の Hub Mini・ロックは**取付・クラウド接続済み**（アプリからの遠隔施解錠OK）。
- ✅ **ブロッカー解消**。`GET /v1.1/devices` が空だった原因は~~リージョン不一致~~ではなく、**トークン発行者がホームの「参加メンバー」でデバイス所有者（ホームオーナー）が別アカウント**だったこと（OpenAPI はオーナーのデバイスしか返さない）。所有者からトークン/シークレットを受領して解決。
  - ⚠️ 現状は**所有者個人アカウントのトークンに依存**している。恒久運用ではホーム所有権を会社管理アカウントへ移譲するのが望ましい。
- **取得済み deviceId**（`node scripts/switchbot-devices.mjs`）:
  - `CED6749F1F5A` … Keypad「キーパッド」← **施設の `switchBotDeviceId` に登録するのはこれ**
  - `C1F07F213D14` … Smart Lock「ロック」（`lockDeviceId` でキーパッドと紐づく。登録しても動くが API 1回分の解決コストがかかる）
  - `EE9A3CCCA686` … Hub Mini「エイトトレーラーハブ」（上2台の hub）
- 切り分けCLI: `node scripts/switchbot-devices.mjs`（`.env.local` の SWITCHBOT_TOKEN/SECRET を使用。
  `keys <id>` で登録パスコード一覧（削除用 id はここでしか取れない）、`createkey <id>` / `deletekey <id> <keyId>` で実機テスト。
  **実機に本物の時限パスコードを書き込む**。permanent には触れない）。

#### ⚠️ 実機で判明した API 実仕様（2026-07-30。以前の実装は**4点すべて**誤っていた。壊さないこと）
ドキュメントだけでは分からず、**実機に通すまで気づけなかった**。`src/lib/switchbot.ts` の冒頭コメントと対で維持する。
**4点すべてが揃わないと解錠できない**（1つでも欠けると「作成は成功するのに開かない」になり、原因が非常に分かりにくい）。
1. **`createKey`/`deleteKey` は Keypad のコマンド。Smart Lock に送ると `160 unknown command`。**
   旧実装はロックへ送っていたため**発行が全て失敗していた**。`resolveKeypad()` が `lockDeviceId` を辿って
   キーパッドへ読み替えるので、施設設定にどちらのIDが入っていても動く。
2. **`startTime`/`endTime` は Unix epoch「秒」（10桁）。** ms を渡すと数万年後の有効期間として登録され、
   **作成は成功するのにパスコードは永久に使えない**（実機で `status` が `normal` のまま＝失効しないことで判別できる。
   正しく秒で入れた場合は期間経過後に `expired` になる）。変換は `toEpochSeconds()`。
3. **`createKey` の応答は空 `{}` で keyId を返さない**（結果は webhook で非同期通知）。
   `deleteKey` に必要な id は `GET /v1.1/devices` の Keypad `keyList` から **`name` で引く**（`name` は端末内で一意が必須）。
   反映に**約5秒**かかるので `KEY_LOOKUP_DELAYS_MS`（累積~13秒）で待つ。短くすると keyId を取り逃がす。
   - 取り逃がした場合も**パスコード自体は有効なので発行は成功扱い**にし、`switchBotKeyId` を書かずに管理者へ通知する
     （＝自動失効できない状態。SwitchBot アプリで手動削除）。予約は確定させる方を優先する。
   - **失効は必ず `deletePasscodeByName(deviceId, 予約ID)` で行う**（`switchBotKeyId` 前提にすると取り逃がし時に
     コードが生き残る）。再発行は「name で削除 → 作成」の順。**同名キーがあると作成せず既存を返す**ので、
     消し漏れると「新コードを保存したのに端末は旧コードのまま」になる。
   - `permanent`（管理者用の常時有効パスコード。現地に id 11/12）は**絶対に削除しない**。
4. **有効期間の前後にグレースが必要**（`PASSCODE_GRACE_MINUTES` = 10分）。**これが「発行できない」の直接原因だった。**
   キーパッドの時計がクラウドより数分遅れているため、`startTime = 予約開始ちょうど` の窓は
   端末視点で「まだ開始前」になり**解錠できない**。作成・クラウド登録・アプリ表示はすべて成功し
   `status` も `normal` なので、実機で試すまで気づけない。
   - 実測: ±24時間の窓→解錠OK / **±5分の窓→解錠OK**（ずれは5分未満）/ 開始=現在・終了=+5,20,60分→**全滅**
   - +9時間シフトした窓は解錠できなかった＝**TZずれではない**（epoch はそのまま解釈される）
   - 受け入れ確認: 「利用中の予約」の窓→解錠OK / 「3時間後の予約」の窓→**解錠されない**
     （窓が実質「常時有効」になっていないことの確認。グレースを触るときは必ずこの陰性テストもやる）
   - ⚠️ グレースは**予約時間外に解錠できる時間そのもの**。安全側に広げすぎないこと。
     利用者に見せる有効期限（`switchBotPasscodeExpiresAt`）は**予約終了そのまま**にし、
     グレースは端末に書く窓だけに適用する（案内・課金との整合を崩さない）。
- 回帰テスト: `__tests__/unit/lib/switchbot.test.ts`（fetch をモックして上記4点を固定）。
- 実機の切り分け手順（また開かなくなったとき用）:
  1. `keys <id>` で登録状況と `status` を見る（`normal` なのに開かないなら窓かグレースを疑う）
  2. permanent が開くか試す → 開けばキーパッド↔ロック連携と入力方法は正常
  3. `createkey <id> 60` のような短窓と、前後に広い窓の両方を試して切り分ける
  4. **テスト後はテストキーを必ず削除する**（未来の窓のコードを残すとその時刻に開いてしまう）
  5. ⚠️ **掃除するときは「permanent 以外を全削除」にしないこと。** キーの `name` は**予約ID**（Firestore の
     自動ID＝20文字前後の英数字）なので、それは**実運用中の予約のパスコード**。消すと利用者が現地で入れない。
     消してよいのは自分が付けたテスト名（`test-` / `accept-` / `margin-` 等）だけ。
     実際に検証中の掃除で利用者の予約のパスコードを消す事故を起こした（2026-07-30）。
- 時限パスコードは**窓を過ぎると `status` が `expired` になり、その後 keyList から消える**。
  「発行から数分で消える」ような独自の期限は無い。一覧から消えていたら、窓が終わったか誰かが消したかのどちらか。

#### 残タスク（実機での単体確認は完了。demo 通しテストと本番設定のみ）
0. ✅ **実機確認済み（2026-07-30）**: 修正後の `src/lib/switchbot.ts` 本体をコンパイルして実機に通し、
   「利用中の予約の窓で解錠OK・未来の予約の窓では解錠されない・keyId 取得OK・ロックIDでもキーパッドに解決・
   permanent 無傷」を確認。テストキーは全削除済み。
1. demo（Vercel `eightbase-demo`）に `SWITCHBOT_TOKEN`/`SWITCHBOT_SECRET` を設定
2. demo 管理画面の施設編集 → SwitchBotデバイスID に **`CED6749F1F5A`（キーパッド）** を登録
3. 「予約→決済→時限パスコード発行→解錠→時間外無効→取消で失効→再発行」を通しテスト
4. demo OK後、本番（Vercel `eightbase`・Production スコープ）に `SWITCHBOT_*` を設定＋本番施設に deviceId 登録。
   **本番は実課金・実機解錠**になる点に注意
- 管理画面の予約日時変更（PATCH）は**解錠コードの有効期間も新しい日時へ貼り替える**（2026-07-30 実装）。
  SwitchBot に「キーの更新」コマンドは無いので削除→作成。**パスコードの数字は使い回す**ので
  利用者へ配り直す必要はない（`switchBotPasscodeExpiresAt` は新しい予約終了に更新される）。
  - 貼り替えに失敗しても**日時変更は巻き戻さない**（予約の移動が主目的）。`switchBotStatus="failed"` ＋
    管理者通知 `switchbot_failed` ＋ 監査 `unlock.failed` を出し、レスポンスに `passcodeWarning` を載せる。
    復旧は管理画面の「再発行」。**黙って捨てないこと**（利用者が入れない状態になる）。
  - 成功時の監査は `unlock.rescheduled`。テスト: `__tests__/unit/api/adminReservationPatch.test.ts`。
- PATCH は**利用者へ日時変更を LINE 通知する**（`sendReservationRescheduled`・2026-07-30 実装）。
  利用者の操作なしに予約が動くので、通知しないと変更に気づけない（解錠できても来る時間が分からない）。
  変更前後の日時を併記し、解錠コードがある場合は「**コードの数字は同じまま**」と明記する。
  ⚠️ パスコードの貼り替えが失敗したときは `hasPasscode: false` で送る（使えないコードを「使える」と案内しない）。
  通知失敗で日時変更は巻き戻さない（他の予約通知と同じ方針）。
- 未連携のままでも予約は確定する（下記「SwitchBot未連携時の暫定運用」）。

### SwitchBot未連携時の暫定運用（実装済み・2026-07-07）
- `reservations/complete`: 要解錠施設（`paymentAmount>0`＝トレーラー）は SwitchBot 未連携(`switchBotDeviceId`未設定)/発行失敗でも**予約は確定**。
  - 未連携→ `switchBotStatus="manual"`＋管理者通知 `switchbot_manual`（手動解錠対応）＋監査 `unlock.manual`。
  - 失敗→ `switchBotStatus="failed"`＋通知 `switchbot_failed`＋監査 `unlock.failed`。
  - 利用者画面（完了/マイ予約）は「解錠コードは準備が整い次第、管理者からご連絡します」。
- 監査ログ: `reservationAuditLogs`（`src/lib/reservationAudit.ts`。token/secret/署名は記録しない）。

## サーバー実装の規約

### 本番は TZ=UTC。日付文字列から曜日を出すときは `getDay()` 禁止
Vercel のサーバーは UTC で動く。`new Date("2026-07-11T00:00:00+09:00").getDay()` は**前日の曜日**を返す（土曜→金曜）。
ローカルは JST なので再現せず、本番だけ壊れる。実際にサウナ（土曜のみ営業）が本番で予約不能になった。
- 曜日は `dayOfWeek()`（`src/lib/date.ts`＝UTC正午基準の `getUTCDay()`）を使う。同方式: `isSaturdayMahjongDate`。
- サーバーコードで日付文字列に `getDay()` / `getMonth()` / `getDate()` を使わない。
- **テストは `TZ=UTC` で走らせる**（`package.json` の test スクリプトで固定済み）。JSTで流すと壊れた実装でも通る。
  jest 内で `process.env.TZ` を代入してもTZは変わらない（プロセス起動時に決まる）。

### Firestore の読み取りを浪費しない
麻雀のクエリは `where("seasonId","==",…).where("eventDate","==",…)` で**当日分に絞る**（等値2条件なので複合インデックス不要）。
シーズン全件スキャンは開催を重ねるほど重くなり、実際に demo で日次無料枠5万件を焼き切って全APIが `RESOURCE_EXHAUSTED` で落ちた。
ポーリングを足すときは必ず先に絞ること。当日系（`api/mahjong/day`・`lib/mahjongDay` 等）は
`seasonId + eventDate` の等値2条件に対応済み。

**通算順位（`/api/{game}/standings`）は scores をシーズン全件スキャンする＝ポーリング禁止。**
順位が動くのは「本日終了」の瞬間だけなので、マウント時と申告後だけ取り直す
（2026-07-28: ダーツ/ビリヤードの15秒ポーリングを撤去、麻雀は `loadCore(silent, withStandings)` で
ポーリング時のみ順位を除外）。

**当日GET（ダーツ/ビリヤード）は開始後 1 read に収める。** 全参加者が12秒間隔でポーリングするため、
開始後は「締切済みは自明＝日程docを読まない」「参加判定は `day.participants` から導く」で
dayState の1 readだけにする。開始前のみ日程doc＋自分のエントリー（決定的ID）を読む。

## 実装状況サマリ（主要機能の現行仕様）

### API 認可（`src/lib/auth.ts`）
- `requireActiveUser(req)`: セッション＋`authorizedUsers.active=true` を確認。**閲覧系**API（一覧・詳細・GET）で使う。
- `requireProfileComplete(req)`: 上記＋`profileComplete=true`。**操作系**（投稿作成/いいね/コメント/予約POST/麻雀の参加表明・申告）で使う。
- 例外（プロフィール登録前に必要）: `/api/auth/liff-login` `/api/auth/invite` `/api/auth/profile` `/api/auth/check`。
- プレビューモードは GET のみ仮ユーザーを返す（読み取り専用）。
- `active=false` は API 直叩きでも拒否、`profileComplete=false` は操作系が 401。

### 予約の二重予約防止（`src/lib/reservations.ts` / `src/app/api/reservations/route.ts`）
- `validateReservationSlot()` を **availability系APIと予約POSTで共用**（過去日・曜日・営業時間・固定枠/最低利用時間・`requireTerms`→`termsAgreed`）。
- 予約POSTは Firestore transaction 内で `facilityId+date` の `reservationLocks` を読み、`intervalsOverlap()` で**時間帯の重なりを判定して拒否**（完全一致キーだけに依存しない）。Google Calendar `checkAvailability` は補助。
- 空き状況の鮮度はクライアント側 `avail:*`（30秒・「更新中」表示）。最終判定はサーバー。

#### 予約↔Google Calendar 同期（SoT = Firestore）
- **真実の源は Firestore（`reservations` + `reservationLocks`）**。Google Calendar は表示・運用用のミラー。
- **空き状況API（`availability`/`week-availability`）は `getBlockingLockedSlots()`（confirmed ＋ 未失効pending の全ロック）＋ **GCal に人が直接入れた予定**（`getCalendarBusySlotsSafe`）の**両方**で塞ぐ。アプリ発の予約は Firestore が正、カレンダー直の予定は GCal が正。
- 予約作成は confirmed ロックを、管理キャンセル(DELETE)はロック削除を行う。**管理の日時変更(PATCH)は transaction で「空き再検証（自分の旧ロックは除外）→ 旧ロック削除＋新ロック作成 → 予約更新」を原子化し、その後 GCal を `updateCalendarEvent()`（無ければ `createCalendarEvent`）で追随**。GCal 更新失敗時は Firestore を旧状態へ巻き戻す（不整合を残さない）。
- GCal 書き込みは作成・更新とも `+09:00`/`Asia/Tokyo`（`googleCalendar.ts`）。

##### GCal に直接入れた予定を「予約済み」として扱う（2026-08-06 の不具合対応）
起きたこと: **Googleカレンダーから入れたトレーラーの予約が、ミニアプリでは空きに見えて予約できてしまった。**
原因は2つあり、両方直さないと塞がらなかった。
1. トレーラーの経路 `POST /api/reservations/pending`（決済つき仮押さえ）が **GCal を一度も見ていなかった**
   （通常の `POST /api/reservations` だけが見ていた）。
2. 旧 `getBookedSlots` が **終日予定（`start.date` のみ）を 00:00〜00:00 の長さゼロ**として扱い、
   終日で入れた予約を素通りさせていた。
- 判定は `src/lib/calendarBusy.ts` に一本化（**種目別・経路別にコピーしない**）。
  `busyIntervalsForDate()` が終日・日跨ぎ・`cancelled` を正規化する（`transparency: transparent` は除外せず予約済み扱い＝下記 2026-09-25 追記）。
  旧 `getBookedSlots` / `checkAvailability` は削除済み。
- ⚠️ **2026-09-25 追記**: MTGスペースで、社員が入れた予定が「予定なし」（`transparency: "transparent"`）に
  なっており、`busyIntervalsForDate` がこれを空き扱いにしていたため、二重予約が起きかけた。
  社員がGoogleカレンダーの「予定あり/予定なし」設定に慣れていないため、その設定に運用で頼らない方針にした:
  **施設カレンダーの予定は、transparency に関係なくすべて予約済み（busy）として扱う**（`busyIntervalsForDate`）。
  cancelled の予定は引き続き除外する。
  そのため、施設カレンダーに「清掃」などのメモ予定を入れると、その時間帯はアプリから予約できなくなる
  （運用上の注意点として周知すること）。**終日予定は Google の既定が「予定なし」**なので、終日でメモを入れるとその日が丸ごと予約不可になる。
  接続チェック画面（`summarizeEventsForDate`）では予定ごとの Google 上の「予定あり/予定なし」表示は残しつつ、
  「予定なし（アプリでは予約済みとして扱います）」と注記する。
- 呼ぶ場所: 空き状況API 2本（表示）＋ `POST /api/reservations`・`POST /api/reservations/pending`（確定前ガード）。
- ⚠️ **判定の向きは意図的に非対称**。予約側は GCal が読めなければ **503 `CALENDAR_UNAVAILABLE` で通さない**
  （読めないまま通すのが今回の事故）。表示側は読めなければ Firestore ぶんだけ出す（画面を止めない）。
- ⚠️ `assertCalendarSlotFree()` は **transaction の外**で呼ぶ（ネットワーク待ちを tx に入れない）。
  ⚠️ `calendarId` 未設定の施設は GCal 連携なし＝スキップする（従来どおり Firestore のみ）。
- ⚠️ 週表示は7日ぶんを **GCal 1リクエスト**で取る（日ごとに叩くと7倍のAPIコール）。
- 回帰テスト: `__tests__/unit/lib/calendarBusy.test.ts` /
  `__tests__/unit/api/reservationCalendarConflict.test.ts`（終日予定で 409・決済リンクを作らない）。
- 残っている未対応: **管理画面の予約日時変更(PATCH)は GCal の手動予定を見ない**（自分のミラーを除外する
  必要があるため別対応）。

##### カレンダー接続チェックと読み取り失敗の検知（2026-09-25 再発防止）
- 管理画面の施設編集に「カレンダー接続チェック」ボタン（`POST /api/admin/facilities/calendar-check`）。
  管理者が指定日の予定件数・予定あり／空き時間・時間帯を確認できる（タイトル等の個人情報・calendarId 自体は返さない）。
- 施設の保存（POST/PUT `/api/admin/facilities`）時、calendarId を含む保存のたびに同じ読み取りを試す。
  読めなければ `calendarWarning` を返す（保存は失敗させない）。**5秒でタイムアウトし、応答を止めない。**
- 空き状況API（`availability`/`week-availability`）で GCal の読み取りに失敗したら、管理者通知
  `calendar_unreadable` を出す。`calendarAlerts/{facilityId}` で施設ごとに**6時間に1回**まで間引く。
- ⚠️ **404 は「calendarId の入力ミス」と「共有漏れ」のどちらもあり得る**（Google Calendar API は、
  存在しないIDにも、存在するが共有されていないIDにも 404 を返すため、レスポンスだけでは区別できない）。
- ⚠️ **別の（無関係な）カレンダーを誤って指定しているケースは、この仕組みでは自動検知できない**
  （calendarId が有効で共有もされていれば「読めた」ことになるため）。予定がある日を選んで
  接続チェックの結果を目視で確認する運用でカバーする。
- ⚠️ **2026-09-28 追記**: 保存時の警告は失敗の種類（404/403/その他/タイムアウト）ごとに違う文言を返すようにした
  （`src/lib/calendarCheckMessages.ts`。接続チェック画面の文言と共用）。レスポンスには従来の `calendarWarning`（文言）に
  加えて `calendarWarningKind`（種別）も載る。
- ログは calendarId 入りの URL を伏せ字にしてから出す（`redactUrls()`・`src/lib/calendarBusy.ts`）。
  gaxios の例外メッセージには calendarId を含む URL がそのまま入るため、`e` を丸ごとログに出さないこと。

##### カレンダー予約が「無料・パスコードなし」なのは仕様（欠陥ではない・2026-08-06 確認）
GCal に直接入れられるのは**社員だけ**（カレンダーの共有設定で担保する。一般会員に編集権限を渡さないこと。
渡すと参加費 20,000 円を回さずにトレーラーを押さえられる＝**コードでは塞げない**）。
社員は**常時有効パスコード**（`permanent`・現地 id 11/12）を持っているため、時限パスコードも要らない。
- したがって「カレンダー予約は課金されない／`reservations` に入らない／管理画面の予約一覧やマイ予約に出ない／
  SwitchBot の時限パスコードが出ない」のは**すべて想定どおり**。塞ぐべきは枠の二重取りだけで、それは上で対応済み。
- ⚠️ **GCal→Firestore の取り込み（webhook/syncToken/cron）を作らないこと。** 上記の前提なら不要で、
  実機のパスコード発行・削除まで自動で動かすと事故（時間外に開く／現地で開かない）の面が増えるだけ。
- 前提が変わる（社員以外もカレンダーに書く／現金予約にも時限パスコードを出したい）場合は、双方向同期ではなく
  **管理画面から予約を代理作成する導線**を作る方が安全。現状 `/api/admin/reservations` は GET のみで、
  作成APIは無い（日時変更 PATCH と削除 DELETE のみ）。

#### 直前予約の禁止（「利用日の N 日前までに予約」）
- 施設設定 `Facility.minAdvanceDays`（**0/未設定 = 制限なし**＝当日も予約可。既存施設は無影響）。
  管理画面の施設編集「何日前までに予約が必要か（日）」で設定する。**facilityId のハードコードはしない**。
  例: `7` なら「利用日の1週間前まで」＝ **今日+7 以降しか予約できない**（ちょうど7日後はOK・6日後はNG）。
- 判定は `validateReservationSlot()` に入れてあるので、**空き状況API・予約POST・トレーラー仮押さえの全経路で効く**。
  理由コードは `TOO_SOON`（400）。過去日 `PAST_DATE` とは別に返す（利用者に理由を出し分ける）。
- クライアント（カレンダーの活性判定）とサーバーは **`earliestBookableDate()` を共用**する。
  ここを別実装にすると「押せるのに予約できない日」ができるので分岐を二重に書かないこと。
- 上限は `BOOKING_HORIZON_DAYS`（=30・予約できる先の上限日数）**未満**。同数以上にすると予約できる日が
  1日も無くなるため、管理APIの `validateAdvanceFields` が 400 で弾く（クライアントにも同じチェック）。
  `BOOKING_HORIZON_DAYS` は予約画面のカレンダー上限と共用（マジックナンバーを二重に持たない）。
- ⚠️ 本番は TZ=UTC。日付の加算は **`addDaysJst()`**（UTC 0時基準 + epoch 加算）を使う。
  `new Date(str).setDate()` はローカル(JST)では通って本番だけ1日ズレる。
  境界値テスト: `__tests__/unit/lib/minAdvanceDays.test.ts`。

#### 同伴者必須の予約（サウナ＝1人で入れない施設）
- 施設設定 `Facility.requireCompanions`（既定 false）＋ `minPartySize`（最低合計人数・予約者本人を含む・既定2）。
  管理画面の施設編集「1人での利用を禁止する」で設定する。**facilityId のハードコードはしない**。
  同伴者の上限は `capacity - 1`（`MAX_COMPANIONS=9` で頭打ち）。
- 予約時、日時を選んだ後に「一緒に入る人」を **アプリ利用者（ゲスト以外）から全員選ぶ**。
  数値で人数を入れる欄は作らない（合計 = 1 + 選択数）。合計が `minPartySize` 未満なら予約ボタンは非活性。
- 候補API `GET /api/reservations/companions`（`requireMemberProfileComplete`）。
  `authorizedUsers.active==true` をメモリで role 判定（guest と自分を除外）→ `users` を `getAll` でピンポイント取得。
  **`/api/members` は使わない**（`src/app/api/members/route.ts:72-73` がスキル未登録者を意図的に落とすため候補として不足）。
  クライアントは `members:companions` キーでキャッシュ（TTL5分）し、**予測変換は `kanaIncludes`（`src/lib/kana.ts`）でメモリ絞り込み**。
- **検証は必ずサーバー（`src/lib/companions.ts` の `validateCompanionsForReservation`）**。
  `POST /api/reservations` と `POST /api/reservations/pending` の両方で、GCal / Square を叩く前に呼ぶ。
  エラーは `COMPANION_REQUIRED` / `COMPANION_INVALID` / `COMPANION_SELF` / `COMPANION_TOO_MANY` / `COMPANION_NOT_ALLOWED`（すべて400）。
  ⚠️ **トランザクションの外**で呼ぶこと（`assertSlotFreeInTx` の read と競合させない）。
  ⚠️ 重複IDの除去は**人数を数える前**（同じ人を2回選んで最低人数を突破させない）。
- 保存: `Reservation.companions`（表示名スナップショット）/ `companionIds`（array-contains用）/ `partySize` / `organizerName`。
  **同伴者0件のときは1フィールドも書かない**（既存予約と doc 形状を完全一致させる。`companionReservationFields()` が空オブジェクトを返す）。
  `partySize` は 2階スペース人数制限型要件（`docs/requirements/2階スペース-人数制限型予約-要件定義.md`）と共有する同一フィールド。
- 同伴者のマイ予約: `GET /api/reservations` が `companionIds array-contains` の2本目のクエリを合成する。
  ⚠️ array-contains に `status` を重ねない（複合インデックスが要る）。status はメモリで絞る。
  ⚠️ **同伴者に返すレコードからは解錠コード・決済情報を必ず落とす**（単独解錠を防ぐ）。キャンセルは同伴者不可（`[id]` DELETE の本人確認で既に403）。
- 同伴者の選択は URL ではなく `src/lib/reservationDraft.ts`（sessionStorage）で confirm 画面へ渡す（lineUserId を履歴・ログに残さない）。
  `clearAuthCache()` から `clearReservationDraft()` を呼ぶ経路を外さないこと（共有端末で前ユーザーの選択が残る）。
- 同伴者へのLINE通知は**なし**（2026-07-29 決定）。
- テスト: `__tests__/unit/lib/{kana,companions,companionResolve}.test.ts` / `__tests__/unit/api/myReservationsCompanion.test.ts`。

### 請求管理（管理画面 `/admin/billing`・2026-08-17 実装）
施設予約（トレーラー等）とゲーム参加費4種目の入金を**1つの表**で見る画面。月別／年別／シーズン別に集計する。
- 正規化と集計は `src/lib/billing.ts`（純関数）。API は `GET /api/admin/billing`。**種目別にコピーしない。**
- **元データは Firestore（`reservations` + `{game}Entries`）。Square API は一覧に使わない。**
  理由: ①Square は「誰が・どの予約/開催日に払ったか」を持たない（紐付けは Firestore にしかない）
  ②Square のアカウント/店舗は用途別に分かれうる（`SQUARE_*` / `SQUARE_{GAME}_*` / 施設ごとの `facilitySecrets`）で、
  一覧のたびに最大5系統を叩くのは重く未設定環境では画面ごと落ちる ③予約の SoT は Firestore。
  → **突き合わせは注文ID(`paymentTransactionId`)／決済ID(`paymentId`)で行う**（一覧に表示・クリックでコピー）。
- 「課金済みなのに未払いのまま」の復旧は既存の**入金確認待ち**（`src/lib/gameEntryPayment.ts`・Square照合つき）が担当。
  請求管理は閲覧・集計に徹する（お金を動かす入り口を二重に作らない）。
- ステータスは予約とゲームで別々の語彙を1つに寄せる: `unpaid / paid / refundRequested / refunded / cancelled / exempt`。
  - ⚠️ **staff の参加表明は `status="paid"` なのに決済フィールドを持たない**。参加費で数えると売上が水増しされるので
    「paid かつ決済の痕跡なし」＝ `exempt`（金額0）に落とす。
  - ⚠️ **予約はキャンセルしても `paymentStatus` は `completed` のまま残る**（admin DELETE）。
    入金済のまま取消された予約は `refundRequested`（返金対応待ち）にして返金漏れを見えるようにする。
- 集計基準は「利用日/開催日」と「入金日」を切替。⚠️ 本番は TZ=UTC なので入金日は必ず `jstDateFromIso()` で JST 暦日に直す。
- ⚠️ **期間を絞ってからクエリする**（全コレクションスキャン禁止・既定は今月）。範囲は単一フィールドの不等号だけで組み、
  seasonId・種別・ステータスの絞り込みはメモリ側で行う（複合インデックスを増やさない）。
- 予約の入金日は `reservations.paidAt`（`/api/reservations/complete` で記録）。**旧データは `updatedAt`→`createdAt` で代用**
  （`updatedAt` は日時変更 PATCH で上書きされるため単独では信用しない）。
- 画面の数字と明細を一致させるため、**サマリーは絞り込み後のレコードから `summarizeBilling()` で再計算**する。
- 回帰テスト: `__tests__/unit/lib/billing.test.ts`（免除・取消後の返金対応・失効・月末/JST境界・二重計上なし）。

#### 返金まわりの連携（2026-08-17 追加）
- **ゲーム参加費の「返金対応待ち／返金済」は「参加費・返金」タブと同じ記録**（`{game}Entries.status`）。
  請求管理は表示のみで、操作は返金タブへリンクする。**返金の入口を二重に作らない。**
- **予約（トレーラー）には返金の記録先が無かった**（`Reservation.paymentStatus: "refunded"` は型にあるだけで
  どこからも書かれていなかった＝入金済のまま取消された予約が永久に「返金対応待ち」で残る）。
  そのため `POST /api/admin/reservations/[id]/refund` を追加し、請求管理から記録できるようにした。
  - ⚠️ **Square の返金操作自体はアプリからは行わない**（4種目と同じ「実返金は Square 管理画面で手動・アプリは記録」方式）。
    実返金APIを足すなら**予約と4種目を一緒に設計する**こと。片側だけ増やすと運用が食い違う。
    ※ 2026-09-25 に例外として4種目の本人による期日前キャンセルだけ自動返金にした
    （`cancelPaidGameEntryWithRefund`）。予約・流会・期限後・入金確認待ちは変えていない。
  - ⚠️ **記録前に Square の `refundedMoney` で返金を照合する**（`evaluateSquareRefund()`）。
    確認できなければ 409 `REFUND_NOT_FOUND`。現金対応など例外は `force: true` でのみ記録し、
    予約に `refundVerified: false` を残す（あとから「照合できていない記録」を洗い出せるように）。
  - 対象は「決済額あり × `paymentStatus=completed` × `status=cancelled`」だけ。利用中の予約は返金済にできない。
  - 監査は `reservationAuditLogs` の `payment.refunded`（実行者つき）。
- **`squareOrders` の `refundPending` / `expiredRefund` を突き合わせて「要返金」を出す**（`applyOrderRefundFlags()`）。
  仮押さえ失効後に課金が成立した決済は、これが無いと画面上ただの「未入金・失効」に見えて**返金漏れになる**。
  読み取りは未入金レコードの注文IDだけ `getAll`（全件スキャンしない）。
- 回帰テスト: `__tests__/unit/api/adminReservationRefund.test.ts`（未返金は 409／force は未照合フラグつきで記録／
  取消前・未入金は 409／冪等）。

#### Square へ辿る導線（「Square で開く」「照合」・2026-08-17 追加）
**Square 管理画面は注文ID(orderId)で検索できない**（orderId は API 用の識別子）。一覧から Square の取引へ
辿るには「決済ID(paymentId)」か「レシートURL」が要る。そこを埋めるのが `POST /api/admin/billing/verify`。
- ⚠️ **verify は読み取り専用**。`orders.get → payments.get` で状態を取り、**保存してよいのは参照情報だけ**
  （`squarePaymentId` / `squareReceiptUrl` / `squareVerifiedAt`）。
  **`paymentStatus` / `status` は絶対に書き換えない**（未払いを paid にする入口は `markGameEntryPaid` だけ）。
  未完了(APPROVED 等)でも参照情報は保存し、状態は画面に出して判断させる。
- ⚠️ **書く側と読む側のフィールドを必ず一致させる**（実際にズレて「照合したのにリンクが出ない」が発生）:
  - 予約は決済時に `paymentId`、旧データには無い → 読む側は **`paymentId ?? squarePaymentId`**
    （一覧 `reservationToBilling` と `POST /api/admin/reservations/[id]/refund` の両方）。
  - **参加費エントリーは決済IDを持たない。`squareOrders/{orderId}.paymentId` に complete が書いている**ので
    一覧側で補う（`applyOrderPaymentIds`）。ここを使わないと入金済でも1件ずつ Square を叩くまで開けない。
    `squareOrders` の読み取りは「未入金 or 決済ID未解決」の注文IDだけ `getAll`（全件スキャン・無駄読みをしない）。
- ⚠️ **URL のドメインは環境で違う**（`squareupsandbox.com` / `squareup.com`）。施設は `facilitySecrets` の
  environment、参加費は `SQUARE_{GAME}_ENVIRONMENT ＞ SQUARE_ENVIRONMENT`。**未設定を黙って本番へ向けない。**
- 回帰テスト: `__tests__/unit/api/adminBillingList.test.ts`（squarePaymentId/squareOrders からリンクが出る・
  サンドボックスのドメイン）・`adminBillingVerify.test.ts`（支払い状態不変・既存 paymentId を壊さない）。

### 決済（現状すべて無効）
- `/api/payments`・`/api/payments/config` は先頭で `501 PAYMENT_DISABLED` を返す。
- 予約APIは `paymentId` を受け付けず、`requirePayment=true` 施設はオンライン予約不可。
- `src/lib/square.ts` は将来用に残置（未使用）。※トレーラー決済は上記「Square決済URLをボタン配置」の別方式で別途検討。

### LINE 認証フロー（`/` と `/login`）
- 共通処理 `runLiffServerLogin()`（`src/lib/liff.ts`）を両画面で使用。
- 環境判定 `detectEnv()`: `?env` 優先、無ければホスト名（localhost→dev / *.vercel.app→review / その他→prod）。**prodで dev LIFF ID にフォールバックしない**。
- 連携成功時は `clearAuthCache()`＋`profileComplete` で分岐（未完了は `/setup-profile` 直行で往復を防止）。
- **ログイン後の行き先は `loginDestination()`（`src/lib/loginDestination.ts`）の1箇所**（2026-09-07 の不具合対応）。
  ゲストは profileComplete に関係なく `/games`。会員・社員は profileComplete で `/reservation` か `/setup-profile`。決済戻りのクエリは引き継ぐ。
  - 起きたこと: QR から入ったゲストが、ログイン後に画面がチカチカして進まない。原因は `profileComplete=false` のゲストを
    `/setup-profile` へ送り、そこで会員専用の `/api/auth/profile`（`requireMember`）が 401 → `/login` → 再ログイン → `/setup-profile` … の往復。
  - 直したこと: 行き先を上の関数に一本化／`/setup-profile` を `AuthGuard` の保護対象にしてゲストは `/games` へ／
    **認証失敗時に自動で `/login` へ飛ばさない**（`AuthRecovery` で再試行ボタンを出す＝往復を構造的に断つ）／LIFF 初期化とブートの多重実行を防ぐ。
  - 回帰テスト: `__tests__/unit/components/authNavigation.test.tsx`（jsdom・往復を6回で打ち切って検出）。**自動リダイレクトを足すときはこのテストを先に見る。**
- 利用申請（`AccessRequestForm`）: **ゲストは会社名が任意**（API も `requestedRole==="guest"` のみ空を許可・2026-09-07）。
  申請後に再度ミニアプリを開いた人には「現在申請中です」を出す（`liff-login` が未連携時に `accessRequests` の pending を1件返し、
  `runLiffServerLogin` が `kind:"pending-request"` を返す）。`/login` では needs-linking と同じ扱い。
- 招待は**メールの招待URL（ボタン）方式・全ロール共通**（2026-07-29にOTPから統一）。
  メールのボタン → LINEミニアプリ `/guest` で引き換え → ゲストは氏名確認のみ、会員/社員は `/setup-profile` へ。
  1URL=1回（最初に開いた1名のみ）・既定2日で失効。`usesUrlInvite()` は常に true。
  ⚠️ **発行済みのOTPは引き続き有効**（`/api/auth/invite` が passcode で照合し `usesUrlInvite` を見ないため）。
  `/login` のコード入力画面もそのために残している。
- **OTPに戻す予定はない**（2026-07-29 決定）。管理画面へ平文パスコードを返す経路と
  `sendPasscodeEmail` は削除済み。メール送信に失敗したときは**招待URL（`guestUrl`）を管理者に出して手動共有**する。
  ※ `passcode` 自体は招待URLに埋め込むトークンとして現役（`buildGuestInviteUrl(passcode)`・`passcodeHash` で照合）。
    「平文を人に見せる用途」だけを廃止した、という区別に注意。未連携でも OTP は自動表示せず、`/` は「招待が必要」案内、OTP入力は `/login` の明示導線のみ。
- ログアウト: `initLiff()` 後 `liff.logout()`＋フラグで `/` の自動再ログインを抑止（「ログアウトしました」画面＋明示ログイン）。ログアウトは `/api/auth/logout` に一本化。
- AuthGuard の認証キャッシュは 60 秒（表示キャッシュとは別扱い。最終判定はサーバー）。

### メンバー一覧・掲示板（デザインハンドオフ準拠）
- 共通UI: `src/components/ui/Sheet.tsx`（BottomSheet/CenterModal）、`src/components/ui/LineContact.tsx`（Avatar/LineGlyph/SNSグリフ/SheetButton 等）。
- メンバー: プロフィールカバー型カード＋スキルチップ絞り込み、タップで詳細ボトムシート（bio/スキル/リンク欄[会社URL・SNS]）。
- 掲示板: 下線タブ＋カード（状態Badge・いいね）、タップで詳細シート、FABから新規投稿シート（種別＋本文＋タグ最大5）。**コメント機能は無し**。
- どちらも詳細は**ボトムシート**（`/members/[id]`・`/timeline/[id]` ルートはディープリンク用に残置）。
- 「いいねした人」一覧（掲示板・イベント詳細の件数横「見る」）は `GET /api/posts/[id]/likes` / `GET /api/events/[eventId]/goods` → 共通 `LikersSheet`。lineUserId→名前・アイコンの解決は `resolveUserSummaries`（`src/lib/userSummaries.ts`・active のみ・ID は返さない）を使い、**ルートごとにコピーしない**。

### 「LINEで連絡」= 友だち追加URL方式（botは使わない）
- 各メンバーが **LINE友だち追加URL**（`memberProfile.lineUrl`）を登録（初回プロフィール=任意、マイページ→スキル・サービス設定でも編集可）。`profileComplete` の必須項目にはしない。
- 「LINEで連絡」は**相手の友だち追加URLを開く**（`openExternalUrl()`＝LIFF `openWindow(external)` / `window.open`）→ B が A を直接追加して個別トーク。**メッセージ送信・bot中継はしない**。
- 未登録の相手はボタン無効＋案内表示（＝登録した人だけ直接つながる方針）。
- 掲示板の「LINEで連絡」は `/api/posts` が投稿者の `lineUrl` を一括取得し `authorLineUrl` として配信。

### プロフィール項目（`memberProfile` / `authorizedUsers.profile`）
- 公開系: `companyName` / `jobTitle` / `industry` / `skills` / `catchphrase` / `bio` / `companyUrl` / `socialLinks{instagram,x,facebook,other}` / `lineUrl`。
- 旧 `occupation` は廃止方針（後方互換で `companyName` にフォールバック）。

### 管理画面ユーザー詳細（`/admin/users`）
- `/api/admin/users` は `authorizedUsers.profile` に加え `users.memberProfile` も返す。
- 詳細パネルで全項目表示（基本情報＝会社名/職種/業種、別途「プロフィール・スキル」節＝キャッチコピー/スキル/自己紹介/会社URL/SNS/LINE連絡先）。

### games API
- `/api/games/rules` はログイン必須（未ログイン取得不可）。
- 汎用の `/api/games/ranking`・`/api/games/cs` は**廃止**（全種目が専用の `standings`/`cs` API と専用ビューを持つため、呼び出し元がゼロだった）。
- **旧「単発ゲーム（大会・トーナメント）」機能は削除済み**（`/games/[id]`・`/api/games`・`/api/games/[gameId]`・
  `/api/admin/games`（CRUD）・`/api/admin/games/[gameId]/*`・型 `Game`/`GameStatus`）。
  シーズン制の4種目に置き換わっており、アプリ内リンク・LINE通知からの参照はゼロだった。
  ※ `games` コレクション自体は各種目の「本日終了」が軽量docを書くので残る。

### 詳細ページ
- `news`/`events`/`games` は個別GET（`/api/news/[id]` `/api/events/[eventId]` `/api/games/[gameId]`）で取得し、一覧の `limit` に依存しない。

### イベント一覧の並び順（LINE「イベントを見る」→ `/events`・2026-09-08）
- 起きたこと: LINE のトークから「イベントを見る」を開くと**過去のイベントが最上段（Featured）に出た**。
  `GET /api/events` は公開済みを **startAt 昇順で全件**（過去含む）返し、`/events` が先頭をそのまま Featured にしていたため。
  `/info` のイベントタブは独自に「今後/過去/すべて」で絞っていたので同じ不具合は出ず、ロジックが2か所に分かれていた。
- 直したこと: 絞り込みと並びを **`src/lib/eventListing.ts` の `filterAndSortEvents(events, filter, todayJst())`** に1本化し、
  `/events` にも「今後 / 過去 / すべて」の `SegmentedTabs` を置いた（既定「今後」＝次に開催されるイベントが Featured）。
  今後＝今日以降を古い順（今日開催は開始時刻を過ぎても含む）／過去＝今日より前を新しい順／すべて＝新しい順。
  `startAt` が不正な doc は今後・過去に出さず「すべて」の末尾（例外にしない）。
- ⚠️ 本番は TZ=UTC。「今日」は `todayJst()`、startAt の暦日は `jstDateFromIso()`（`src/lib/date.ts` へ移設。
  `billing.ts` からの再エクスポートは維持）で **JST に直して比べる**。UTC のまま比べると JST 0〜9時開始のイベントが前日扱いになる。
- API 側は変えていない（並び替えは表示側。`/info` と SWR キー `events:list` を共有するため片方だけ API を変えると噛み合わない）。
- 回帰テスト: `__tests__/unit/lib/eventListing.test.ts`（並び・JST 境界・不正日付・入力不変）。

### LINE 公式アカウント配信（role 別文面・宛先）
- 一斉配信の宛先は必ず `getActiveLineUserIdsByRoles(roles)`（`src/lib/firebaseAdmin.ts`）で **登録ユーザーの選択 role のみ**に絞る。**friend 全体への broadcast API は使わない**（未登録フォロワー＝第三者に届く）。
- コンテンツ公開: news/event/game は doc の `lineNotify`（既定ON）＋ `lineBroadcastAudience: UserRole[]`（未設定は種別デフォルト＝news/event: member+staff / game: all）に従い、`broadcastContentPublished(contentType, title, audience)`（`src/lib/line.ts`）が **role 別文面**で送る。ゲストは会員専用ルートに入れないので news/event のゲスト宛リンクは `/info`。管理UIは news/events の編集画面（`LineAudienceField`）。cron 公開（`api/cron/publish`）も同設定を参照。
- **開催日の中止（流会）は参加者へLINEで通知する**（4種目共通・`sendGameForfeitNotice`）。
  宛先は**その開催日の参加者だけ**（lineUserId を個別 push・一斉配信APIは使わない）。
  未払いの人にも送る（当日来ても開催されないため）＝文面だけ返金有無で出し分ける。
  送信はトランザクションの**外**（コミット後）で `Promise.allSettled`＝失敗しても中止処理は巻き戻さない。
  ※ `pushMessage` は `LINE_CHANNEL_ACCESS_TOKEN` 未設定ならスキップする（テスト・未構成環境で誤送信しない）。
- 管理者アプリ「メッセージ送信」（`/admin/messages`・`/api/admin/messages`）: 自由文＋任意リンクを宛先 role 選択で `sendAdminMessage` 配信。送信履歴は `adminMessageLogs`。要件: `docs/requirements/LINE公式アカウント-配信文面-区分-要件定義.md`。

#### ⚠️ 配信通数の上限（2026-07-31 本番で発生）— 「送れない」の第一容疑者
**LINE は宛先1人＝1通で数える。** multicast も同じで、登録者50人へニュース1本＝50通。
無料の「コミュニケーションプラン」は月200通しかないため、数本の一斉配信で枯れる。
上限に達すると LINE が 429 を返し、**ニュース/イベント/管理メッセージが一切届かなくなる**。
- 症状: 管理画面のニュース一覧に「LINE配信失敗」バッジ（`lineNotifyResult.ok === false`）。
  LINE Official Account Manager 側は「配信可能数を超えています」と表示する。
- 復旧はプラン変更か翌月のリセット待ち。**コードでは直せない**。
- 残量は送信画面に常時表示する（`getMessageQuota()` = `/v2/bot/message/quota` + `/quota/consumption`）。
  対象人数 > 残量なら送る前に警告を出す。原因調査より先にここを見ること。

**この障害で判明した設計上の落とし穴（戻さないこと）**
1. **`multicastMessage` の戻り値を捨てない。** 以前 `sendAdminMessage` が `void` で結果を捨てていたため、
   LINE が全件拒否しても API は `success: true`、画面は「N名へ送信しました」と表示していた。
   切り分けが極端に難しくなるので、`ok` を見て 502＋理由を返す。
2. **失敗理由は `describeLineError()` で日本語にして doc/レスポンスに残す。** 429/401/403 は
   「何をすれば直るか」まで書く。生の英文だけだと原因に辿り着けない。
3. **`notifyContentPublishedOnce` は失敗しても `lineNotifiedAt`（通知済みの主張）を維持する。**
   二重送信は防げるが、**上限超過は1通も届いていないのに「送信済み」で固定される**ため、
   増枠しても再送されない。救済は管理画面の「LINE再送」ボタン
   （`POST /api/admin/line-resend` → `notifyContentPublishedOnce(..., { force: true })`）だけ。
   **自動再送は作らない**（意図せず全員へ二重配信する）。
4. **イベントもニュースと同じ `notifyContentPublishedOnce` を通す。** 以前は `broadcastContentPublished`
   を直接呼んでいたため、下書き↔公開を往復するたびに全員へ再配信して通数を浪費し、
   失敗も `lineNotifyResult` に残らず管理画面から見えなかった。
5. `multicastMessage` にも `pushMessage` と同じトークン未設定ガードを入れる（`Bearer undefined` で叩かない）。
- 回帰テスト: `__tests__/unit/lib/lineDelivery.test.ts`（429の扱い・force再送・残量計算を固定）。
## 利用者アプリの新デザイン（2026-09-07・白背景グラスモーフィズム）
設計の正は Figma（https://www.figma.com/design/SNUucb2sXvTpYRFBawiu9h ページ 3-0 部品／4 ゲスト／5 入居者）。
- 共通部品は `src/components/ui/eb/`（`Button` / `GlassCard` / `SegmentedTabs` / `StatusPill` / `Field`+`inputClass` / `PageHeading` / `PageBg`）。
  トークンは `globals.css` の `--eb-*`。**肌色・生成り系（`#FAF9F6` `#F4F1EA` `#231714` 等の旧色）を新しく書かない。**
- 方針: 押せるものは高さ56・画面に濃いボタンは1つ・状態は色＋文字ラベル・本文15px以上・説明は1文。
- `MonthCalendar variant="game"` はゲーム用の44px円セル。**既定の見た目は施設予約と共用なので変えない。**
- ボトムバーは既存の `RichMenu` をそのまま使う（新部品は作らない・ユーザー指示）。
- 見出し「GAME」は `/games` ページが出す。各 LeagueView は見出しを出さない（二重見出しを避ける）。
- 2026-09-07 追加: 利用者アプリの全画面（Info・掲示板・メンバー・マイページ・ログイン・ダーツ／ビリヤード／ポーカー）を新デザインに揃えた。対象外は管理画面・demo／preview ページ。
- **施設予約は「施設を選択」のブロックだけ以前の UI のまま**、それ以外（見出し RESERVE・カレンダー・時間選択・同伴者・確認・完了・決済・マイ予約・DatePicker／TimePicker）は新デザイン（ユーザー指示・2026-09-07。一度「カレンダーだけ」に戻したが「古臭い」とのことで再度こちらに）。
  カレンダーの**空き状況の点（緑／金）と凡例は出さない**（ユーザー指示）。空きの判定ロジックは残っているが表示は数字だけ。
- リーグのピラミッドは `public/league-pyramid.jpg`（クリスタル画像・M1 マゼンタ／M2 ブルー／M3 ゴールド）を黒のヒーローカードに置く（`LeaguePyramid.tsx`）。**段ラベル（左固定・ゴールド箔風の Noto Serif JP）と「あなた」フラッグ付きで浮遊するアバターは旧 3D 版と同じ表現**（ユーザー指示）。**画像自体は動かさない（ユーザー指示）**。アバターはピラミッドの上（所属する段の面の中央）に重ね、ゆっくり浮遊するだけ（`eb-pyramid-float`・reduced-motion で停止）。位置は `LABEL_TOP` / `AVATAR_TOP` / `PYRAMID_OFFSET_X`。ヒーローは `src/components/LeaguePyramidHero.tsx`（**4種目共通**。麻雀 `LeaguePyramid.tsx` と `games/GameLeagueBoard.tsx` の両方がこれを使う。種目差は tierKeys だけ）。`LeaguePyramid3D.tsx` は未使用で残置。

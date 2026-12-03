# Google 試算表報名後端設定

目前正式報名頁已接上共用後端，可直接分享 `registration.html` 網址。以下步驟供重新部署或建立另一份名單使用。

網站使用 Google Apps Script 寫入私人 Google 試算表，參加者不必登入 Google。公開名單只包含報名的姓名、人數、希望日期、識別碼與送出時間；請使用願意讓同行者看到的姓名或暱稱。

## 1. 建立資料來源

1. 在 [Google Apps Script](https://script.google.com/) 建立專案，將 `Code.gs` 完整貼入。
2. 在編輯器上方選擇 `setup`，按「執行」，以要管理名單的 Google 帳號授權。
3. `setup()` 會建立「首爾旅行・共同報名名單」試算表，並將 ID 存在 Script Properties。若專案綁定既有試算表，則使用該試算表。重跑不會清空資料。
4. 執行記錄會顯示試算表連結。**試算表保留私人，不必發布到網路或開啟任何人編輯。** 若只想邀請共同管理者，另以 Google 試算表正常分享。

## 2. 部署 Web app

1. 選「部署」→「新增部署作業」→ 類型「網頁應用程式」。
2. 執行身分選「我」，存取權選「任何人」（不是僅限已登入的 Google 使用者）。
3. 完成部署並複製 `https://script.google.com/macros/s/部署識別碼/exec` 網址；不要使用 `/dev`。
4. 用無痕視窗開啟 `你的網址?action=list`，應看到 `{"ok":true,"registrations":[],...}`，不應出現 Google 登入畫面。

若組織帳號不能選「任何人」，需由管理員允許，或用具備這個部署選項的 Google 帳號。

## 3. 連接獨立 HTML

1. 開啟網站的 `registration.html`，在資料來源設定輸入上面的 `/exec` 網址並連接，不必修改 HTML 程式碼。
2. 複製頁面提供的共用連結（`registration.html?api=...`），將**完整連結**交給參加者。所有人必須使用同一個後端網址，才會看到同一份名單。
3. 分別用一般與無痕視窗開啟共用連結，在其中一邊測試報名、另一邊重新整理名單。

## 維護與確認

- 取消報名：在試算表刪除該筆**整列**，不要只清除姓名。取消後各頁重新整理即可同步。
- 不要修改標題列或解除隱藏的第六欄。前五欄為 `id、name、people、date、createdAt`，第六欄 `nameJson` 保存完整原始姓名，避免公式注入及文字格式損失；它不會額外公開。請透過表單新增，勿直接編輯資料列。
- 姓名最多 40 字，人數為 1–99 整數，希望日期須有效且年份為 1900–2100；上限 5,000 筆。不限制希望日期必須落在某段期間。
- 網站 POST 使用 `text/plain` 與 `no-cors`。瀏覽器不能直接讀取 POST 結果，因此會再用 `action=status&id=...` 確認識別碼真的已寫入，才顯示成功。不要把 `fetch()` 沒報錯當成已報名。有效識別碼的輸入驗證失敗，會暫存 10 分鐘的拒絕結果，供 `action=status` 回傳 `rejected: true` 與可公開錯誤訊息；服務忙碌、配額等暫時性錯誤不會記為永久拒絕。
- 重送相同識別碼與相同資料只記一筆。多人同時送出時使用 Script Lock，寫入後先 `flush()` 再釋放。試算表預先配置的列數不足時，會在持有同一把鎖期間自動擴充，最多配置 5,001 列（含標題）。
- 後端不包含使用者自行修改或刪除的 API。資料來源網址是公開服務位置，不能當作密碼；任何取得網址的人都能讀取名單與送出資料。這是小型同行報名使用方式，沒有完整的使用者驗證或防濫用系統。
- Apps Script 與試算表有 Google 使用配額；超出配額時需稍後再試。正式分享前先測試跨瀏覽器新增、連續點擊與斷網情況。
- 更新程式後：部署 → 管理部署作業 → 編輯 → 新版本 → 部署。沿用同一部署網址，可避免重新分享連結。

官方文件：[Web apps](https://developers.google.com/apps-script/guides/web)、[Content Service 與 JSONP](https://developers.google.com/apps-script/guides/content)、[LockService](https://developers.google.com/apps-script/reference/lock/lock)。

## 開發者本機檢查

在儲存庫根目錄執行 `node --test registration-backend/test.cjs`。測試以 Node 內建 mock 模擬 Apps Script 與試算表，涵蓋輸入驗證、公式防護、重送去重、鎖定競態、拒絕結果查詢、JSONP 與容量限制；不會連線或寫入真實 Google 試算表。部署後仍需完成上述兩個瀏覽器共用名單的實際驗證。

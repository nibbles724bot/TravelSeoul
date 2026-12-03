> 已於 2026-12-03 遷移至 Cloudflare D1。本目錄是封存程式，以下為歷史設定；正式後端請參考 ../registration-api/README.md。舊部署以 read-only-guard.gs 取代 doPost（原 doPost 改名 legacyDoPostDisabled_），只保留讀取備份。

# Google 試算表報名後端設定

目前正式報名頁已接上共用後端，可直接分享 `registration.html` 網址。以下步驟供重新部署或建立另一份名單使用。

網站使用 Google Apps Script 寫入私人 Google 試算表，參加者不必登入 Google。公開名單只包含報名的姓名、參加狀態、人數、希望日期、備註、識別碼與送出時間；請使用願意讓同行者看到的姓名或暱稱。

## 1. 建立資料來源

1. 在 [Google Apps Script](https://script.google.com/) 建立專案，將 `Code.gs` 完整貼入。
2. 在編輯器上方選擇 `setup`，按「執行」，以要管理名單的 Google 帳號授權。
3. **舊版更新也先執行 `setup()`**：它會保留既有六欄或九欄資料，升級為十欄，新增缺少的備註、刪除憑證雜湊與參加狀態欄位，再部署新版本。`setup()` 會建立「首爾旅行・共同報名名單」試算表，並將 ID 存在 Script Properties。若專案綁定既有試算表，則使用該試算表。重跑不會清空資料。
4. 執行記錄會顯示試算表連結。**試算表保留私人，不必發布到網路或開啟任何人編輯。** 若只想邀請共同管理者，另以 Google 試算表正常分享。

## 2. 部署 Web app

1. 選「部署」→「新增部署作業」→ 類型「網頁應用程式」。
2. 執行身分選「我」，存取權選「任何人」（不是僅限已登入的 Google 使用者）。
3. 完成部署並複製 `https://script.google.com/macros/s/部署識別碼/exec` 網址；不要使用 `/dev`。
4. 用無痕視窗開啟 `你的網址?action=list`，應看到 `{"ok":true,"registrations":[],...}`，不應出現 Google 登入畫面。

若組織帳號不能選「任何人」，需由管理員允許，或用具備這個部署選項的 Google 帳號。

## 3. 連接獨立 HTML

1. 正式報名頁已固定使用共用後端，直接分享 `registration.html` 網址即可。
2. 若自行部署另一份網站，在 HTML 的 `DEFAULT_API_URL` 設定自己的 `/exec` 網址；不提供頁面內更換後端的入口，也不接受 `?api=` 指定其他來源。
3. 用一般與無痕視窗分別測試參加／不參加、備註顯示與統計。任何瀏覽器都可刪除回覆，操作前會確認。

## 維護與確認

- 刪除回覆：每筆回覆皆提供刪除按鈕，任何訪客均可刪除，無需登入或裝置憑證。操作前會顯示確認提示。
- 不要修改標題列。欄位依序為 `id、name、people、date、createdAt、nameJson、memo、memoJson、deleteHash、participation`；第六、八、九欄隱藏。JSON 備份保留原始文字，避免公式注入與格式損失；請透過表單新增，勿直接修改資料列。
- 姓名最多 40 字，備註選填、最多 200 字。參加狀態 `joining` 的人數為 1–99 整數，希望出發日期選填，可留空；有填寫時須為 1900–2100 年的有效日期；`not_joining` 代表不參加，人數須為 0、日期留空，仍可公開註記原因；上限 5,000 筆。不限制希望日期必須落在某段期間。姓名與備註會公開，請勿填寫敏感資訊。
- POST 使用 `text/plain`、CORS，優先讀取實際寫入回覆；無法讀取時以 GET status 確認，確認成功後才顯示成功。新增 POST 可省略 `action` 或指定 `register`，欄位為 `{id,name,people,date?,memo?,participation?,deleteToken?,website:''}`；新的前端應提供 32 隨機位元組轉成的 64 位十六進位 `deleteToken`。省略憑證的舊版仍能報名，但不能自行取消。`participation` 省略時為 `joining`，舊資料此欄空白也視為參加；參加者省略 `date` 會存成空字串，不參加仍須明確送出空日期；不參加送出 `participation:'not_joining',people:0,date:''`。
- 取消 POST 為 `{action:'delete',id,deleteToken,requestId}`，`id` 與獨立的 `requestId` 都須為 UUID。確認使用 `?action=status&id=報名ID&requestId=本次操作ID`；刪除不要求憑證。成功為 `{ok:true,found:false,deleted:true}`，驗證拒絕為 `{ok:true,rejected:true,message,...}`。操作回條綁定報名 ID，不能用來查別筆報名。一般新增確認僅需 `?action=status&id=報名ID`。
- 新增與取消先寫入並 `flush()`，再更新快取回條。一般成功回條保存 30 秒、取消操作回條與確定的驗證拒絕保存 10 分鐘；快取失效時會讀試算表。忙碌或服務故障等暫時錯誤不會記為驗證拒絕。
- 名單快取 10 秒，網站新增／取消會立即清除；主辦人直接修改試算表，最多等 10 秒重新整理即可反映。大型名單超出快取大小時直接讀試算表，仍可正常使用。
- 重送相同識別碼、公開資料（含參加狀態）及刪除憑證只記一筆。刪除不能替舊記錄補上新憑證。所有寫入與冷名單快取建立均使用 Script Lock，列數不足時持鎖擴充，最多配置 5,001 列（含標題）。取消完成後前端需清除待重送的報名資料；再次送出已刪除的相同 ID 會成為新報名。
- 資料來源網址是公開服務位置，不能當作密碼；任何取得網址的人都能讀取名單與送出資料。所有訪客都有取消權限。這是小型同行報名用途，沒有完整帳號或防濫用系統。
- Apps Script 與試算表有 Google 使用配額；超出配額時需稍後再試。正式分享前先測試跨瀏覽器新增、連續點擊與斷網情況。
- 更新程式後：部署 → 管理部署作業 → 編輯 → 新版本 → 部署。沿用同一部署網址，可避免重新分享連結。

官方文件：[Web apps](https://developers.google.com/apps-script/guides/web)、[Content Service 與 JSONP](https://developers.google.com/apps-script/guides/content)、[LockService](https://developers.google.com/apps-script/reference/lock/lock)。

## 開發者本機檢查

在儲存庫根目錄執行 `node --test registration-backend/test.cjs`。測試以 Node 內建 mock 模擬 Apps Script 與試算表，涵蓋輸入驗證、備註公式防護、刪除授權、六／九欄資料遷移、參加與不參加驗證、選填日期、重送去重、鎖定競態、回條與快取失效、JSONP 及容量限制；不會連線或寫入真實 Google 試算表。部署後仍需完成上述兩個瀏覽器共用名單的實際驗證。

目前刪除規則：依主辦人要求，所有訪客均可刪除任何回覆；delete POST 不需 deleteToken。舊雜湊欄位保留以相容既有資料，但不作為刪除權限條件。

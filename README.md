# bunny days｜小兔的首爾假期

繁體中文、Miffy 繪本風格的六天五夜首爾互動旅行手帳。原生 HTML / CSS / JavaScript，無建置步驟；互動地圖透過 CDN 載入 Leaflet 與 OpenStreetMap 圖磚。

## 線上網站

[開啟首爾旅行手帳](https://nibbles724bot.github.io/TravelSeoul2027/) · [住宿資訊](https://nibbles724bot.github.io/TravelSeoul2027/rooms.html)

## 開啟

直接以瀏覽器開啟 `index.html`，或執行 `python3 -m http.server 8000`，瀏覽 http://localhost:8000 。可部署至任何靜態主機（含 GitHub Pages）。

## 功能

- 六天行程頁籤與鍵盤左右鍵、Home / End 切換
- 景點地圖搜尋連結
- 第二天韓服與仁寺洞、第三天聖水與首爾林、第四天汝矣島與益善洞、第五天醫美與島山
- 六大分類完整行李清單（共 45 項），分類與總進度、可展開收合、列印全部項目；localStorage 保留勾選狀態並遷移舊清單記錄
- 全台幣四項預算：機票、住宿、餐飲、交通；比例色條與總額
- 列印時包含全部六天行程
- 響應式排版與減少動態偏好支援

未指定出發日期、航班及療程，因此時間為參考，不含預訂。醫美是否施作、恢復期與適航性需由合格醫師個別評估。旅遊及醫療參考連結收錄於網站內，查核日期 2026-11-26。

視覺為 Miffy 風格靈感的自製向量插畫與版面，非官方合作。未使用官方圖檔。

## 路線與日期

每日地圖以街區概略座標標示造訪順序，連線不是實際導航。Leaflet/CDN 或圖磚無法載入時可用整日 Google Maps 連結及各站 NAVER 搜尋。交通時間為估算，未確認的出口交由 NAVER 查詢，不提供虛構出口號碼。

行程日期固定為 2027/4/2–4/7，頁首與每日頁籤顯示日期；出發日期選擇器與集中提醒區塊已移除。個別景點的休館與參訪資訊保留於行程內。美食清單除固定的一隻雞外為區域菜系備選，可用 NAVER 選定餐廳。

## 地點實景照片

每個行程停靠點配有本地實景照片。優先採用確切景點，缺乏合適照片時以該街區或餐點實拍作參考，圖片說明明確區分，避免誤認為店內或診所照片。

照片來自 Wikimedia Commons 與 Unsplash，作者、授權及原始來源收錄於 `photo-credits.html` 和 `assets/photos/credits.json`。照片以 CSS 縮圖裁切，未宣稱呈現即時季節、店內裝潢或目前營業狀態。

## 地鐵路線

收錄使用者提供的首爾市政府繁體中文地鐵路線圖，提供頁內縮圖、完整大圖及官方來源連結。原圖：https://tchinese.seoul.go.kr/wp-content/uploads/2025/12/subway-map-tc-2500.jpg 。

## 清明連假日期

預設六天五夜為 2027-04-02 至 2027-04-07；依政府機關行事曆，清明連假為 4/3–4/6，另需請 4/2、4/7 兩天假。第 2 天為週六，避開景福宮週二休館與北村週日住宅巷弄避訪日。第 4 天上午汝矣島輪中路賞櫻，第 5 天（4/6）安排江南醫美與島山，第 6 天搭長榮 BR155 由金浦返松山，2027 花期與活動尚待公告。

## 春日視覺

Miffy 繪本風格結合櫻花粉、暖白、鼠尾草綠與橘色小兔洋裝。主視覺加入自製 SVG 櫻花枝與輕量花瓣動態，支援減少動態偏好；行程實景照片與交通功能保留。

## 獨立線上報名頁

[報名狀況](https://nibbles724bot.github.io/TravelSeoul2027/registration.html) 為獨立 HTML，使用 Cloudflare Workers + D1 儲存共用回覆，保留 GitHub Pages 網址與小兔櫻花風格。

支援參加／不參加、姓名、人數、希望日期（選填）與 Memo；不參加不計入旅行人數。所有人可刪除任一回覆，刪除前顯示頁面內確認視窗。姓名欄位停用自動完成。

前端直接以 JSON API 讀寫，沒有 Google Apps Script 或試算表請求。目前已停止新增報名，保留名單，頁面不提供編輯、刪除或新增報名入口，也不顯示同步時間、護照繳交狀態或勾選框。回訪先顯示註明的本機快照，再背景更新。寫入必須收到後端確認才顯示成功。

正式 API：https://seoul-registration-api.jky95k8szm.chatgpt.site/api/registrations

後端原始碼與資料庫遷移位於 [registration-api](registration-api/README.md)。已匯入並逐欄核對舊資料。Google 試算表保留為唯讀備份，舊 POST 已停用並提示重新開啟新版；`registration-backend/` 僅保留舊程式歷史，禁止重新當成正式後端發布。遷移快照只保留本機 `migration-backups/`，不提交 Git。

檢查：`node --test tests/registration.test.cjs`；在 `registration-api/` 執行 `node --test tests/api.test.mjs`。舊 Apps Script 測試僅供封存版本參考。

住宿頁列出明洞 PJ 酒店的入住與退房時間、地址及交通。

新增[韓國 App 建議](https://nibbles724bot.github.io/TravelSeoul2027/index.html#apps)：NAVER Map、Papago、k.ride 優先安裝；CATCHTABLE Global、WOWPASS 依需求使用，附官方 App Store／Google Play 及使用說明連結。


## 語言切換

頁首支援繁體中文、韓文與英文，選擇會記錄於目前裝置並套用至其他頁面。翻譯檔保存在 `locales/en.json` 與 `locales/ko.json`，由 `i18n.js` 處理動態文字及無障礙標籤；不使用即時第三方翻譯服務。新增網站文字時，請同步更新兩個翻譯檔的對應鍵。姓名、留言和輸入值保留原文；地圖底圖及既有下載 PDF 維持原版。

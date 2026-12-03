# 報名 API · Cloudflare Workers + D1

由 Sites 部署，`.openai/hosting.json` 保留正式專案識別碼與 `DB` 綁定。前端仍由 GitHub Pages 提供。

- `GET /api/registrations?action=list`：全部公開回覆。
- `GET /api/registrations?action=status&id=UUID`：確認寫入／刪除結果。
- `POST /api/registrations`：register／update／delete；任何訪客可新增、編輯、刪除。update 需附原始 expected 回覆，避免覆蓋同時編輯的資料。
- `OPTIONS`：允許無憑證 CORS，前端不需要 API 密鑰。
- `POST /api/import`：只在遷移期間以秘密環境變數 MIGRATION_TOKEN 開啟；正式遷移完成後已移除該變數。

姓名 1–40 字，Memo 最多 200 字。參加人數 1–99，日期選填；不參加為 0 人且日期留空。所有 SQL 參數均經綁定，重送同 ID 相同內容不重複新增。容量上限 5,000 筆。

`npm ci` 後執行 `node --test tests/api.test.mjs`，以 Node SQLite 實際執行 SQL 測試。`npm run db:generate` 產生 schema-only migration；已套用的遷移勿修改。`bash scripts/build.sh`、`node scripts/validate-artifact.mjs` 建立與檢查 Worker。

`worker/index.js` 為正式原始碼；`dist/` 不納入 Git。部署透過 Sites 的原始碼同步與版本發布流程，密鑰不放在 GitHub。匯入工具從不回顯的 stdin 接收密鑰與快照路徑。

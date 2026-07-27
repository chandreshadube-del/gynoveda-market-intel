# Retail Consultancy OS — Apps Script

`retail_consultancy_os_v5.gs` is the complete master build (v5.1) of the Retail
Consultancy OS that runs inside the Google Sheet workbook (CONFIG, CITY_MASTER/_V2,
COMPETITOR_DB, PROSPECTS, CLIENT_CRM, FINANCIALS, …).

## Deploy
1. Open the workbook → Extensions → Apps Script.
2. Delete everything in the editor (Ctrl+A → Delete).
3. Paste the entire contents of `retail_consultancy_os_v5.gs`. Save.
4. Run `onOpen` once (grant permissions), then run `setupAllTriggers`.
5. Optional CONFIG keys: `GEMINI_API_KEY`, `GEMINI_MODEL` (default
   `gemini-2.0-flash`), `GOOGLE_MAPS_API_KEY`, `DRIVE_FOLDER_ID`,
   `SLIDES_TEMPLATE_ID`, `YOUR_EMAIL`.

Requires the V8 runtime (default). v5.1 changes are listed in the CHANGELOG at the
bottom of the script.

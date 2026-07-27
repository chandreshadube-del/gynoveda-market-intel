// ╔══════════════════════════════════════════════════════════════════════════════╗
// ║  RETAIL CONSULTANCY OS — MASTER BUILD v5.1 (REFINED + FUTURE-PROOFED)        ║
// ║  Single file. 60+ functions. Batch I/O, Parallel Fetch, AI Integrated.       ║
// ║                                                                              ║
// ║  BASED ON: v5.0 (merged v4.2 + v4.1, 14 bugs fixed)                          ║
// ║  v5.1 REFINEMENTS: 8 additional fixes (see CHANGELOG at bottom)              ║
// ║                                                                              ║
// ║  COMPREHENSION GATES:                                                        ║
// ║  • CG-001: getSheet() returns null on missing (never throws)                 ║
// ║  • CG-002: getSheetStrict() throws on missing (use when required)            ║
// ║  • CG-003: getCitySheet() abstracts V1/V2 schema detection                   ║
// ║  • CG-004: getDynamicRow() replaces all hardcoded cell references            ║
// ║  • CG-005: exportCSV/GeoJSON off-by-one fixed (r=1 not r=2)                  ║
// ║  • CG-006: Population projection is idempotent (writes to separate column)   ║
// ║  • CG-007: colIndex() returns -1 safely; colIndexStrict() throws             ║
// ║  • CG-008: All strategy frameworks use dynamic row lookup                    ║
// ║  • CG-009: safeAlert() never crashes in trigger context (v5.1)               ║
// ║  • CG-010: callGemini() — model configurable via CONFIG (v5.1)               ║
// ║                                                                              ║
// ║  REQUIRES: V8 runtime (default in new Apps Script projects)                  ║
// ║                                                                              ║
// ║  INSTRUCTIONS:                                                               ║
// ║  1. DELETE everything in your Apps Script editor (Ctrl+A → Delete)           ║
// ║  2. Paste this ENTIRE file                                                   ║
// ║  3. Save (Ctrl+S)                                                            ║
// ║  4. Select onOpen → Run (grant permissions if asked)                         ║
// ║  5. Select setupAllTriggers → Run                                            ║
// ║  6. Optional: add GEMINI_MODEL to CONFIG (default: gemini-2.0-flash)         ║
// ║  7. Done. Never paste fragments again.                                       ║
// ╚══════════════════════════════════════════════════════════════════════════════╝

var SCRIPT_VERSION = '5.1';
var TZ = 'Asia/Kolkata';  // v5.1: unambiguous IANA timezone (was 'IST')


// ═══════════════════════════════════════════════════════════════
// MODULE 0: CONFIG, UTILITIES, CITY ALIASES, COMPREHENSION GATES
// ═══════════════════════════════════════════════════════════════

/**
 * CG-001: Reads CONFIG sheet into key-value object.
 * Skips rows starting with ⚠ (comments).
 * Stores row numbers for updateConfigValue().
 */
function getConfig() {
  var cs = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('CONFIG');
  if (!cs) throw new Error('CONFIG sheet not found. This is a fatal error — the system cannot operate without CONFIG.');
  var data = cs.getDataRange().getValues();
  var config = {};
  for (var i = 1; i < data.length; i++) {
    if (data[i][0] && !String(data[i][0]).startsWith('⚠')) {
      config[data[i][0]] = data[i][1];
      config['_row_' + data[i][0]] = i + 1;
    }
  }
  config._sheet = cs;
  return config;
}

function updateConfigValue(config, key, value) {
  var rk = '_row_' + key;
  if (config[rk] && config._sheet) config._sheet.getRange(config[rk], 2).setValue(value);
}

function safeRun(fn, name) {
  try { fn(); } catch (e) {
    Logger.log('❌ ' + name + ': ' + e.message);
    try {
      var c = getConfig();
      if (c.YOUR_EMAIL) MailApp.sendEmail({ to: c.YOUR_EMAIL, subject: '⚠️ Retail OS Error: ' + name, body: e.message + '\n\n' + e.stack });
    } catch (me) {}
  }
}

/**
 * CG-009 (v5.1): Alert that never crashes.
 * SpreadsheetApp.getUi() throws when called from a time-based trigger —
 * this wrapper falls back to Logger.log so trigger runs survive.
 */
function safeAlert(msg) {
  try { SpreadsheetApp.getUi().alert(msg); }
  catch (e) { Logger.log('[ALERT] ' + msg); }
}

/**
 * CG-010 (v5.1): Central Gemini caller. Model is configurable via CONFIG
 * key GEMINI_MODEL (fallback: gemini-2.0-flash) so a model deprecation
 * never requires a code change. Returns null on any failure.
 */
function callGemini(config, prompt, maxTokens, temperature) {
  if (!config.GEMINI_API_KEY) return null;
  var model = config.GEMINI_MODEL || 'gemini-2.0-flash';
  try {
    var resp = UrlFetchApp.fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + config.GEMINI_API_KEY,
      { method: 'post', contentType: 'application/json',
        payload: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: maxTokens || 500, temperature: temperature != null ? temperature : 0.7 } }),
        muteHttpExceptions: true });
    var result = JSON.parse(resp.getContentText());
    if (result.candidates && result.candidates[0] && result.candidates[0].content)
      return result.candidates[0].content.parts[0].text;
    Logger.log('Gemini API (' + model + '): ' + resp.getContentText().substring(0, 300));
    return null;
  } catch (e) { Logger.log('Gemini error: ' + e.message); return null; }
}

/**
 * CG-001: Soft sheet getter — returns null if sheet doesn't exist.
 * Use for optional sheets, version detection, fallback patterns.
 */
function getSheet(name) {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name) || null;
}

/**
 * CG-002: Strict sheet getter — throws if sheet doesn't exist.
 * Use when the sheet is REQUIRED for the operation.
 */
function getSheetStrict(name) {
  var s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!s) throw new Error('Sheet "' + name + '" not found. Create it first.');
  return s;
}

/**
 * CG-003: City schema abstraction.
 * Returns { sheetName, ceiHeader, sheet } — detects V2 or V1 automatically.
 */
function getCitySheet() {
  var v2 = getSheet('CITY_MASTER_V2');
  if (v2) return { sheetName: 'CITY_MASTER_V2', ceiHeader: 'CEI_Score_V2', sheet: v2 };
  var v1 = getSheet('CITY_MASTER');
  if (v1) return { sheetName: 'CITY_MASTER', ceiHeader: 'CEI_Score', sheet: v1 };
  throw new Error('Neither CITY_MASTER nor CITY_MASTER_V2 found.');
}

function sheetToObjects(sheetName, startRow) {
  startRow = startRow || 1;
  var sheet = getSheetStrict(sheetName);
  var data = sheet.getDataRange().getValues();
  var headers = data[0];
  var objects = [];
  for (var i = startRow; i < data.length; i++) {
    if (!data[i][0] && !data[i][1]) continue;
    var obj = {};
    headers.forEach(function(h, idx) { obj[h] = data[i][idx]; });
    obj._row = i + 1;
    objects.push(obj);
  }
  return { headers: headers, data: objects, sheet: sheet };
}

/**
 * CG-007: Soft column index — returns -1 if column not found.
 */
function colIndex(headers, name) {
  return headers.indexOf(name);
}

/**
 * CG-007: Strict column index — throws if column not found.
 */
function colIndexStrict(headers, name) {
  var idx = headers.indexOf(name);
  if (idx === -1) throw new Error('Column "' + name + '" not found in headers: ' + headers.join(', '));
  return idx;
}

function safeSetCol(row, headers, colName, value) {
  var idx = headers.indexOf(colName);
  if (idx >= 0) row[idx] = value;
}

/**
 * CG-004: Dynamic row lookup by key column value.
 * Replaces ALL hardcoded cell references (B18, B4, etc.)
 */
function getDynamicRow(sheet, keyColumnIndex, keyName) {
  var data = sheet.getDataRange().getValues();
  for (var i = 0; i < data.length; i++) {
    if (data[i][keyColumnIndex] === keyName) return i + 1;
  }
  return -1;
}

/**
 * Helper: Set a value in a sheet by looking up the label in column A.
 */
function setByLabel(sheet, label, value) {
  var rowIdx = getDynamicRow(sheet, 0, label);
  if (rowIdx > 0) sheet.getRange(rowIdx, 2).setValue(value);
  return rowIdx > 0;
}

/**
 * Helper: Get a value from a sheet by looking up the label in column A.
 */
function getByLabel(sheet, label) {
  var rowIdx = getDynamicRow(sheet, 0, label);
  if (rowIdx > 0) return sheet.getRange(rowIdx, 2).getDisplayValue();
  return '';
}

function safeFetch(url, options, retries) {
  retries = retries || 3;
  var delay = 1000;
  for (var a = 1; a <= retries; a++) {
    try {
      var r = UrlFetchApp.fetch(url, options || { muteHttpExceptions: true });
      var code = r.getResponseCode();
      if (code === 200) return r;
      if (code === 429 || code >= 500) { Utilities.sleep(delay * a); continue; }
      return r;
    } catch (e) { if (a < retries) Utilities.sleep(delay * a); }
  }
  return null;
}

function buildCityAliasMap() {
  var map = {};
  try {
    var sheet = getSheet('CITY_ALIASES');
    if (!sheet) return map;
    var data = sheet.getDataRange().getValues();
    for (var i = 1; i < data.length; i++) {
      var p = String(data[i][0]).trim();
      if (!p) continue;
      map[p.toLowerCase()] = p;
      for (var c = 1; c < data[i].length; c++) {
        var a = String(data[i][c]).trim();
        if (a) map[a.toLowerCase()] = p;
      }
    }
  } catch (e) {}
  return map;
}

function detectCities(text) {
  var aliasMap = buildCityAliasMap();
  var base = ['Mumbai','Delhi','Bengaluru','Bangalore','Hyderabad','Chennai','Pune',
    'Ahmedabad','Surat','Jaipur','Lucknow','Indore','Nagpur','Bhopal','Patna',
    'Vadodara','Coimbatore','Kochi','Chandigarh','Kolkata','Guwahati','Bhubaneswar',
    'Ranchi','Dehradun','Mysuru','Noida','Gurgaon','Gurugram','Thane','Nashik',
    'Rajkot','Varanasi','Agra','Amritsar','Jodhpur','Raipur','Virar','Navi Mumbai',
    'Thiruvananthapuram','Trivandrum','Visakhapatnam','Vizag'];
  var allNames = Object.keys(aliasMap);
  base.forEach(function(c) { if (allNames.indexOf(c.toLowerCase()) === -1) allNames.push(c.toLowerCase()); });
  var tl = text.toLowerCase();
  var found = {};
  allNames.forEach(function(n) {
    var idx = tl.indexOf(n);
    if (idx === -1) return;
    var b = idx > 0 ? tl[idx-1] : ' ';
    var af = idx+n.length < tl.length ? tl[idx+n.length] : ' ';
    if (/[a-z]/.test(b) || /[a-z]/.test(af)) return;
    found[aliasMap[n] || n] = true;
  });
  return Object.keys(found);
}


// ═══════════════════════════════════════════════════════════════
// DYNAMIC DATA SOURCE ROUTER
// ═══════════════════════════════════════════════════════════════

function getDynamicEndpoint(feedName, fallbackUrl) {
  var sheet = getSheet('DATA_SOURCES');
  if (!sheet) return fallbackUrl;
  var data = sheet.getDataRange().getValues();
  var urlCol = data[0].indexOf('URL');
  var feedsCol = data[0].indexOf('Feeds_Into');
  if (urlCol === -1 || feedsCol === -1) return fallbackUrl;
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][feedsCol]).toLowerCase().indexOf(feedName.toLowerCase()) >= 0) {
      var url = String(data[i][urlCol]).trim();
      if (url.startsWith('http')) return url;
    }
  }
  return fallbackUrl;
}


// ═══════════════════════════════════════════════════════════════
// MODULE 1: MENU & TRIGGERS
// ═══════════════════════════════════════════════════════════════

function onOpen() {
  var ui = SpreadsheetApp.getUi();
  ui.createMenu('🏪 Retail OS')
    .addSubMenu(ui.createMenu('🏙️ City Intelligence')
      .addItem('Auto-Enrich Missing City Data ⚡', 'menuAutoEnrichCityMaster')
      .addItem('Project 2026 Populations', 'menuProject2026Population')
      .addItem('Score All Cities (CEI)', 'menuScoreAllCities')
      .addItem('Export CSV → QGIS', 'menuExportToQGIS')
      .addItem('Generate City Report…', 'menuGenerateCityReport'))
    .addSubMenu(ui.createMenu('📡 Intelligence')
      .addItem('Run Competitor Radar Now', 'menuCompetitorRadar')
      .addItem('Run D2C Prospect Radar Now', 'menuD2CRadar')
      .addItem('Run Job Monitor Now', 'menuJobMonitor')
      .addItem('Setup Rival Map', 'menuSetupRivals'))
    .addSubMenu(ui.createMenu('👥 Client Management')
      .addItem('Generate Invoice…', 'menuGenerateInvoice')
      .addItem('Check Conflicts…', 'menuCheckConflicts')
      .addItem('Send Monthly Brief to Subscribers', 'menuSendMonthlyBrief'))
    .addSubMenu(ui.createMenu('🔍 Data Scraping')
      .addItem('Scrape Competitor Stores…', 'menuScrapeCompetitors')
      .addItem('Bulk Scan All Cities…', 'menuBulkScan')
      .addItem('Geocode Missing Coordinates', 'menuGeocodeCompetitors')
      .addItem('Setup Rental Monitor…', 'menuSetupRentalMonitor')
      .addItem('Check Rental Listings Now', 'menuCheckRentals')
      .addItem('D2C Category Scan…', 'menuD2CCategoryScan'))
    .addSubMenu(ui.createMenu('📐 Strategy Frameworks')
      .addItem('Calculate TAM/SAM/SOM…', 'menuCalcTAM')
      .addItem('Generate Store P&L…', 'menuStorePnL')
      .addItem('Score City Risks…', 'menuScoreRisks')
      .addItem('Generate Business Case…', 'menuGenBusinessCase')
      .addItem('Recommend Expansion Model…', 'menuExpansionModel'))
    .addSubMenu(ui.createMenu('📈 Reports')
      .addItem('Refresh Dashboard', 'menuRefreshDashboard')
      .addItem('Monthly P&L Summary', 'menuMonthlyPnL'))
    .addSeparator()
    .addItem('⚙️ Setup All Triggers (run once)', 'setupAllTriggers')
    .addItem('ℹ️ System Status', 'showSystemStatus')
    .addToUi();
}

function setupAllTriggers() {
  ScriptApp.getProjectTriggers().forEach(function(t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('triggerJobMonitor').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(6).inTimezone(TZ).create();
  ScriptApp.newTrigger('triggerCompetitorRadar').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(7).inTimezone(TZ).create();
  ScriptApp.newTrigger('triggerD2CRadar').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(8).inTimezone(TZ).create();
  ScriptApp.newTrigger('triggerMorningBriefing').timeBased().atHour(8).everyDays(1).inTimezone(TZ).create();
  ScriptApp.newTrigger('checkRentalMonitors').timeBased().onWeekDay(ScriptApp.WeekDay.WEDNESDAY).atHour(9).inTimezone(TZ).create();
  ScriptApp.newTrigger('triggerWeeklyRescore').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(23).inTimezone(TZ).create();
  ScriptApp.newTrigger('triggerMonthlyBrief').timeBased().onMonthDay(1).atHour(9).inTimezone(TZ).create();
  safeAlert('✅ All 7 triggers active (IST)!\n\n• Monday 6 AM: Job monitor\n• Monday 7 AM: Competitor radar\n• Monday 8 AM: D2C radar\n• Daily 8 AM: Morning briefing\n• Wednesday 9 AM: Rental monitor\n• Sunday 11 PM: City re-scoring\n• 1st of month: Monthly brief');
}

function showSystemStatus() {
  var config = getConfig();
  var triggers = ScriptApp.getProjectTriggers();
  var sheets = SpreadsheetApp.getActiveSpreadsheet().getSheets().map(function(s){return s.getName()});
  var cityInfo = getCitySheet();
  var s = '🏪 RETAIL OS v' + SCRIPT_VERSION + ' — STATUS\n═══════════════════\n\n';
  s += '📋 Sheets (' + sheets.length + '): ' + sheets.join(', ') + '\n\n';
  s += '⏰ Triggers: ' + triggers.length + '\n';
  s += '🏙️ City Schema: ' + cityInfo.sheetName + ' (CEI: ' + cityInfo.ceiHeader + ')\n';
  s += '\n⚙️ Config:\n';
  s += '  Email: ' + (config.YOUR_EMAIL || '❌ NOT SET') + '\n';
  s += '  Gemini: ' + (config.GEMINI_API_KEY ? '✅ (' + (config.GEMINI_MODEL || 'gemini-2.0-flash') + ')' : '⚠️') + '\n';
  s += '  Maps API: ' + (config.GOOGLE_MAPS_API_KEY ? '✅' : '⚠️') + '\n';
  safeAlert(s);
}

// Trigger wrappers
function triggerMorningBriefing() { safeRun(morningBriefing, 'morningBriefing'); }
function triggerCompetitorRadar() { safeRun(weeklyCompetitorRadar, 'competitorRadar'); }
function triggerD2CRadar() { safeRun(weeklyD2CRadar, 'D2CRadar'); }
function triggerMonthlyBrief() { safeRun(sendMonthlyIntelligenceBrief, 'monthlyBrief'); }
function triggerWeeklyRescore() { safeRun(scoreAllCities, 'autoRescore'); }
function triggerJobMonitor() { safeRun(weeklyJobMonitor, 'jobMonitor'); }

// Menu wrappers
function menuScoreAllCities() { scoreAllCities(); }
function menuExportToQGIS() { exportToQGIS(); }
function menuCompetitorRadar() { weeklyCompetitorRadar(); safeAlert('✅ Competitor radar complete.'); }
function menuD2CRadar() { weeklyD2CRadar(); safeAlert('✅ D2C prospect scan complete.'); }
function menuJobMonitor() { weeklyJobMonitor(); safeAlert('✅ Job monitor complete.'); }
function menuSendMonthlyBrief() { sendMonthlyIntelligenceBrief(); }
function menuRefreshDashboard() { safeAlert('Dashboard auto-refreshes.'); }
function menuGenerateCityReport() {
  var r = SpreadsheetApp.getUi().prompt('Generate City Report', 'Enter city name:', SpreadsheetApp.getUi().ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() === SpreadsheetApp.getUi().Button.OK) generateCityReport(r.getResponseText().trim());
}
function menuGenerateInvoice() {
  var r = SpreadsheetApp.getUi().prompt('Generate Invoice', 'Enter Client ID (e.g., C001):', SpreadsheetApp.getUi().ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() === SpreadsheetApp.getUi().Button.OK) generateInvoice(r.getResponseText().trim());
}
function menuMonthlyPnL() { monthlyPnLSummary(); }
function menuCheckConflicts() { checkCityConflicts(); }
function menuBulkScan() { menuBulkScanInit(); }
function menuGeocodeCompetitors() { geocodeOptimized(); }


// ═══════════════════════════════════════════════════════════════
// MODULE 2: CEI CITY SCORER (DYNAMIC V1/V2 SCHEMA)
// v5.1: safeAlert — this runs from the Sunday trigger, where
// SpreadsheetApp.getUi() used to crash the whole rescore.
// ═══════════════════════════════════════════════════════════════

var CEI_WEIGHTS = {
  'Population_Lakh':        { weight: 0.12, min: 0.5, max: 120 },
  'PerCapita_Income_K':     { weight: 0.18, min: 40,  max: 350 },
  'Internet_Pct':           { weight: 0.12, min: 20,  max: 85  },
  'Organised_Retail_Score': { weight: 0.10, min: 1,   max: 10  },
  'D2C_Order_Index':        { weight: 0.18, min: 1,   max: 10  },
  'ONDC_Adoption_Score':    { weight: 0.10, min: 1,   max: 10  },
  'Literacy_Pct':           { weight: 0.08, min: 50,  max: 95  },
  'Festive_Season_Boost':   { weight: 0.12, min: 1.0, max: 1.5 }
};

function scoreAllCities() {
  var cityInfo = getCitySheet();
  var sheet = cityInfo.sheet;
  var fullRange = sheet.getDataRange();
  var allValues = fullRange.getValues();
  var headers = allValues[0];

  var colCEI = headers.indexOf(cityInfo.ceiHeader);
  if (colCEI === -1) colCEI = headers.indexOf('CEI_Score');
  var colTier = headers.indexOf('Tier');
  var colRec = headers.indexOf('Recommendation');
  var colLast = headers.indexOf('Last_Scored');

  if (colCEI === -1 || colTier === -1) throw new Error('Missing output columns (CEI_Score/Tier) in ' + cityInfo.sheetName);

  var scored = 0, errors = [];
  var now = new Date();

  for (var i = 1; i < allValues.length; i++) {
    var row = allValues[i];
    if (!row[headers.indexOf('City')]) continue;

    var score = 0, missing = [];
    Object.keys(CEI_WEIGHTS).forEach(function(col) {
      var colIdx = headers.indexOf(col);
      if (colIdx === -1) return;
      var raw = parseFloat(row[colIdx]);
      if (isNaN(raw) || raw === 0) { missing.push(col); return; }
      var w = CEI_WEIGHTS[col];
      score += Math.min(1, Math.max(0, (raw - w.min) / (w.max - w.min))) * w.weight * 10;
    });

    if (missing.length > 3) { errors.push(row[headers.indexOf('City')]); continue; }
    if (missing.length > 0) {
      var pw = 1; missing.forEach(function(f) { pw -= CEI_WEIGHTS[f].weight; });
      if (pw > 0) score = score / pw;
    }

    var cei = parseFloat(score.toFixed(2));
    row[colCEI] = cei;
    row[colTier] = cei >= 7 ? 'T1' : cei >= 5 ? 'T2' : 'T3';
    if (colRec >= 0) row[colRec] = cei >= 7 ? 'GO ✅' : cei >= 5 ? 'WATCH 👀' : 'SKIP ❌';
    if (colLast >= 0) row[colLast] = now;
    scored++;
  }

  fullRange.setValues(allValues);
  safeAlert('✅ ' + scored + ' cities scored in ' + cityInfo.sheetName +
    '\n(Single batch write)' + (errors.length > 0 ? '\n⚠️ Skipped (>3 missing): ' + errors.join(', ') : ''));
}


// ═══════════════════════════════════════════════════════════════
// MODULE 3: QGIS CSV EXPORTER (WITH GIS ERROR LOGGING)
// CG-005: off-by-one fixed (r=1)
// ═══════════════════════════════════════════════════════════════

function exportToQGIS() {
  var config = getConfig();
  if (!config.DRIVE_FOLDER_ID) { safeAlert('❌ DRIVE_FOLDER_ID not set.'); return; }
  var folder = DriveApp.getFolderById(config.DRIVE_FOLDER_ID);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var cityInfo = getCitySheet();
  var r = [];

  r.push(exportCSV(ss, folder, cityInfo.sheetName, 'qgis_cities_latest.csv',
    ['City','State','Latitude','Longitude',cityInfo.ceiHeader,'Tier','Recommendation','Population_Lakh','PerCapita_Income_K']));
  r.push(exportCSV(ss, folder, 'COMPETITOR_DB', 'qgis_competitors_latest.csv',
    ['Brand_Name','Category','City','Locality','Pincode','Latitude','Longitude','Store_Format','Chain_Tier','Rating','Review_Count','Price_Level','Business_Status']));

  var geoWarnings = exportGeoJSON(ss, folder, cityInfo.sheetName, cityInfo.ceiHeader);
  r.push('✓ cities_for_felt.geojson');

  var alertMsg = '✅ QGIS exports ready!\n\n' + r.join('\n');
  if (geoWarnings > 0) alertMsg += '\n\n⚠️ GIS WARNING: ' + geoWarnings + ' locations skipped (missing Lat/Lng). Run the Geocoder.';

  safeAlert(alertMsg);
}

/**
 * CG-005: Loop starts at r=1 (first data row after headers).
 */
function exportCSV(ss, folder, sheetName, fileName, cols) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) return '❌ ' + sheetName + ' not found';
  var data = sheet.getDataRange().getValues();
  var h = data[0];
  var ci = cols.map(function(c) { return h.indexOf(c); }).filter(function(i) { return i >= 0; });
  if (ci.length === 0) return '❌ No matching columns in ' + sheetName;
  var rows = [ci.map(function(i) { return h[i]; }).join(',')];
  for (var r = 1; r < data.length; r++) {
    if (!data[r][0] && !data[r][1]) continue;
    rows.push(ci.map(function(i) {
      var v = data[r][i]; if (v == null) return '';
      var s = String(v);
      return (s.includes(',') || s.includes('"') || s.includes('\n')) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(','));
  }
  var ex = folder.getFilesByName(fileName);
  while (ex.hasNext()) ex.next().setTrashed(true);
  folder.createFile(fileName, rows.join('\n'), MimeType.CSV);
  return '✓ ' + fileName + ' (' + (rows.length - 1) + ' rows)';
}

/**
 * CG-005: Loop starts at r=1. Includes GIS error counting.
 */
function exportGeoJSON(ss, folder, sheetName, ceiHeaderName) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) return 0;
  var data = sheet.getDataRange().getValues();
  var h = data[0]; var c = {};
  h.forEach(function(hdr, i) { c[hdr] = i; });
  var features = [];
  var skippedCount = 0;
  for (var r = 1; r < data.length; r++) {
    var lat = parseFloat(data[r][c['Latitude']]);
    var lng = parseFloat(data[r][c['Longitude']]);
    if (isNaN(lat) || isNaN(lng)) { skippedCount++; continue; }
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [lng, lat] },
      properties: { city: data[r][c['City']]||'', state: data[r][c['State']]||'',
        cei: data[r][c[ceiHeaderName]]||0, recommendation: data[r][c['Recommendation']]||'', tier: data[r][c['Tier']]||'' }});
  }
  var gj = JSON.stringify({ type: 'FeatureCollection', features: features }, null, 2);
  var ex = folder.getFilesByName('cities_for_felt.geojson');
  while (ex.hasNext()) ex.next().setTrashed(true);
  folder.createFile('cities_for_felt.geojson', gj, MimeType.PLAIN_TEXT);
  return skippedCount;
}


// ═══════════════════════════════════════════════════════════════
// MODULE 4: COMPETITOR RADAR (DYNAMIC ROUTED + RIVAL CATEGORY)
// ═══════════════════════════════════════════════════════════════

var WATCH_BRANDS = [
  'Nykaa','Mamaearth','Plum Goodness','Minimalist','mCaffeine',
  'WOW Skin Science','Kapiva','Healthkart','Lenskart','Specsmakers',
  'Haldiram','Bira 91','Chai Sutta Bar','Chaayos','Mokobara','Noise',
  'boAt','Bewakoof','FabIndia','Jockey India'
];

function weeklyCompetitorRadar() {
  var config = getConfig();
  var compSheet = getSheetStrict('COMPETITOR_DB');
  var compH = compSheet.getDataRange().getValues()[0];
  var alerts = [];
  var newRows = [];
  var weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  // BUG-010: Read rival categories from COMP_RIVALS
  var rivalsDict = {};
  var rs = getSheet('COMP_RIVALS');
  if (rs) {
    var rData = rs.getDataRange().getValues();
    for (var r = 1; r < rData.length; r++) {
      if (rData[r][0]) rivalsDict[rData[r][0].toString().toLowerCase()] = rData[r][1];
    }
  }

  var baseUrl = getDynamicEndpoint('COMPETITOR_DB via Radar', 'https://news.google.com/rss/search?q=');

  var requests = WATCH_BRANDS.map(function(brand) {
    var q = encodeURIComponent('"' + brand + '" new store India OR expansion OR launch');
    return { url: baseUrl + q + '&hl=en-IN&gl=IN&ceid=IN:en', muteHttpExceptions: true };
  });

  var responses = UrlFetchApp.fetchAll(requests);

  responses.forEach(function(response, index) {
    if (response.getResponseCode() !== 200) return;
    var brand = WATCH_BRANDS[index];
    var actualCategory = rivalsDict[brand.toLowerCase()] || 'Auto-detected';

    try {
      var doc; try { doc = XmlService.parse(response.getContentText()); } catch (e) { return; }
      var ch = doc.getRootElement().getChild('channel');
      if (!ch) return;

      ch.getChildren('item').slice(0, 5).forEach(function(item) {
        var title = item.getChildText('title') || '';
        var link = item.getChildText('link') || '';
        var pub = new Date(item.getChildText('pubDate') || '');
        if (isNaN(pub.getTime()) || pub < weekAgo) return;

        var cities = detectCities(title);
        if (cities.length > 0) {
          alerts.push({ brand: brand, title: title.substring(0, 120), link: link, cities: cities });
          var nr = new Array(compH.length).fill('');
          safeSetCol(nr, compH, 'Brand_Name', brand);
          safeSetCol(nr, compH, 'Category', actualCategory);
          safeSetCol(nr, compH, 'City', cities[0]);
          safeSetCol(nr, compH, 'Source', 'Dynamic Radar');
          safeSetCol(nr, compH, 'Date_Discovered', new Date());
          safeSetCol(nr, compH, 'Alert_Sent', true);
          newRows.push(nr);
        }
      });
    } catch (e) { Logger.log('Radar [' + brand + ']: ' + e.message); }
  });

  if (newRows.length > 0) {
    compSheet.getRange(compSheet.getLastRow() + 1, 1, newRows.length, compH.length).setValues(newRows);
  }

  // Generate rival prospects
  var rivalProspects = [];
  alerts.forEach(function(alert) {
    alert.cities.forEach(function(city) {
      var rivals = generateRivalProspects(alert.brand, city);
      rivalProspects = rivalProspects.concat(rivals);
    });
  });

  // Update config tracking
  updateConfigValue(config, 'LAST_COMPETITOR_RADAR_DATE', new Date().toLocaleString('en-IN'));
  var zeros = parseInt(config.RADAR_CONSECUTIVE_ZEROS) || 0;
  if (alerts.length === 0) {
    zeros++;
    updateConfigValue(config, 'RADAR_CONSECUTIVE_ZEROS', zeros);
    if (zeros >= 2 && config.YOUR_EMAIL)
      MailApp.sendEmail({ to: config.YOUR_EMAIL, subject: '⚠️ Radar: ' + zeros + ' weeks with 0 results', body: 'Check if Google News RSS is still working.' });
  } else {
    updateConfigValue(config, 'RADAR_CONSECUTIVE_ZEROS', 0);
  }

  if ((alerts.length > 0 || rivalProspects.length > 0) && config.YOUR_EMAIL) {
    var rivalSection = '';
    if (rivalProspects.length > 0) {
      rivalSection = '\n\n🎯 AUTO-GENERATED RIVAL PROSPECTS (' + rivalProspects.length + ')\n' +
        '═══════════════════════════════════════\n' +
        rivalProspects.map(function(r) {
          return '→ Pitch ' + r.brand + ' (' + r.category + ') for ' + r.city + '\n  Reason: ' + r.reason;
        }).join('\n\n') + '\n\nAll added to PROSPECTS as Hot 🔥.';
    }
    MailApp.sendEmail({ to: config.YOUR_EMAIL, subject: '📡 ' + alerts.length + ' competitor movements' + (rivalProspects.length > 0 ? ' + ' + rivalProspects.length + ' rival prospects' : ''),
      body: alerts.map(function(a) { return '🔴 ' + a.brand + ' → ' + a.cities.join(', ') + '\n   ' + a.title + '\n   ' + a.link; }).join('\n\n') + rivalSection });
  }
}


// ═══════════════════════════════════════════════════════════════
// MODULE 5: D2C PROSPECT RADAR (DYNAMIC ROUTED)
// v5.1 FIX: Series stage readiness matched against the captured
// "series X" group — previously c.includes('a') scanned the whole
// title for the letter "a" (nearly always true).
// ═══════════════════════════════════════════════════════════════

function weeklyD2CRadar() {
  var config = getConfig();
  var pSheet = getSheetStrict('PROSPECTS');
  var pH = pSheet.getDataRange().getValues()[0];
  var ed = pSheet.getDataRange().getValues();
  var existing = [];
  for (var i = 2; i < ed.length; i++) { if (ed[i][0]) existing.push(String(ed[i][0]).toLowerCase()); }
  var found = [];

  var baseUrl = getDynamicEndpoint('PROSPECTS', 'https://news.google.com/rss/search?q=');

  ['D2C brand funding India 2025 2026','direct to consumer Series A India','beauty brand offline India','food FMCG brand funding India','health wellness D2C India'].forEach(function(q) {
    try {
      var response = safeFetch(baseUrl + encodeURIComponent(q) + '&hl=en-IN&gl=IN&ceid=IN:en');
      if (!response) return;
      var doc; try { doc = XmlService.parse(response.getContentText()); } catch (e) { return; }
      var ch = doc.getRootElement().getChild('channel');
      if (!ch) return;
      ch.getChildren('item').slice(0, 5).forEach(function(item) {
        var title = item.getChildText('title') || '';
        var link = item.getChildText('link') || '';
        var c = title.toLowerCase();
        var isSeries = c.match(/series ([abc])/i);
        var isSeed = c.includes('seed');
        if (!isSeries && !isSeed && !c.includes('funding') && !c.includes('raise')) return;
        var readiness = 5;
        if (isSeries) {
          var stageLetter = isSeries[1].toLowerCase();
          if (stageLetter === 'a') readiness = 7;
          else if (stageLetter === 'b') readiness = 8;
          else readiness = 9;
        }
        if (c.includes('offline') || c.includes('store')) readiness++;
        readiness = Math.min(10, readiness);
        var cr = c.match(/₹?\s*(\d+)\s*cr/i);
        var cleanTitle = title.substring(0, 60);
        if (existing.some(function(n) { return n.includes(cleanTitle.substring(0, 20).toLowerCase()); })) return;
        found.push({ name: cleanTitle, stage: isSeries ? isSeries[0] : 'Seed', amount: cr ? cr[1]+'Cr' : '?',
          readiness: readiness, priority: readiness >= 8 ? 'Hot 🔥' : readiness >= 6 ? 'Warm' : 'Watch', link: link });
        existing.push(cleanTitle.toLowerCase());
      });
      Utilities.sleep(500);
    } catch (e) {}
  });

  found.forEach(function(p) {
    var nr = new Array(pH.length).fill('');
    safeSetCol(nr,pH,'Brand_Name',p.name); safeSetCol(nr,pH,'Category','D2C');
    safeSetCol(nr,pH,'Funding_Stage',p.stage); safeSetCol(nr,pH,'Funding_Amount_Cr',p.amount);
    safeSetCol(nr,pH,'Expansion_Readiness',p.readiness); safeSetCol(nr,pH,'Priority_Flag',p.priority);
    safeSetCol(nr,pH,'Outreach_Status','Not Started'); safeSetCol(nr,pH,'Source','Dynamic D2C Radar'); safeSetCol(nr,pH,'Notes',p.link);
    pSheet.appendRow(nr);
  });

  updateConfigValue(config, 'LAST_D2C_RADAR_DATE', new Date().toLocaleString('en-IN'));
  if (found.length > 0 && config.YOUR_EMAIL)
    MailApp.sendEmail({ to: config.YOUR_EMAIL, subject: '🎯 ' + found.length + ' new D2C prospects',
      body: found.map(function(p) { return '• ' + p.name + ' | ' + p.stage + ' | ' + p.priority; }).join('\n') });
}


// ═══════════════════════════════════════════════════════════════
// MODULE 6: MORNING BRIEFING
// ═══════════════════════════════════════════════════════════════

function morningBriefing() {
  var config = getConfig();
  if (!config.YOUR_EMAIL) return;
  var crm = sheetToObjects('CLIENT_CRM', 2);
  var today = new Date();
  var sections = [];
  var warnings = [];
  if (config.NONCOMPETE_CHECKED !== 'TRUE' && config.NONCOMPETE_CHECKED !== true) warnings.push('⚠️ Non-compete NOT checked');
  if (config.INDEMNITY_INSURANCE !== 'TRUE' && config.INDEMNITY_INSURANCE !== true) warnings.push('⚠️ Indemnity insurance NOT purchased');
  if (warnings.length > 0) sections.push('⚖️ COMPLIANCE\n' + warnings.join('\n'));
  var overdue = [], upcoming = [];
  crm.data.forEach(function(c) {
    if (!c['Next_Action_Date'] || c['Stage'] === 'Completed' || c['Stage'] === 'Lost') return;
    var d = new Date(c['Next_Action_Date']);
    if (isNaN(d.getTime())) return;
    var diff = Math.floor((d - today) / (1000*60*60*24));
    if (diff < 0) overdue.push('🔴 OVERDUE ' + Math.abs(diff) + 'd: ' + c['Brand_Name'] + ' — ' + c['Next_Action']);
    else if (diff <= 3) upcoming.push('⚠️ Due ' + diff + 'd: ' + c['Brand_Name'] + ' — ' + c['Next_Action']);
  });
  if (overdue.length || upcoming.length) sections.push('📋 ACTIONS\n' + overdue.concat(upcoming).join('\n'));
  if (sections.length === 0) sections.push('✅ All clear.');
  MailApp.sendEmail({ to: config.YOUR_EMAIL,
    subject: '📋 ' + (overdue.length ? overdue.length + ' overdue | ' : '') + 'Daily Briefing',
    body: sections.join('\n\n') + '\n\n' + SpreadsheetApp.getActiveSpreadsheet().getUrl() });
}


// ═══════════════════════════════════════════════════════════════
// MODULE 7: CONFLICT OF INTEREST CHECKER
// BUG-005: guard against missing columns
// ═══════════════════════════════════════════════════════════════

function checkCityConflicts() {
  var crm = sheetToObjects('CLIENT_CRM', 2);
  var sheet = crm.sheet; var headers = crm.headers;

  // CG-007: Guard — verify required columns exist
  var confCol = colIndex(headers, 'Conflict_Check');
  var compCol = colIndex(headers, 'Competing_Client_ID');
  if (confCol === -1 || compCol === -1) {
    safeAlert('❌ Missing columns: Conflict_Check and/or Competing_Client_ID in CLIENT_CRM.');
    return;
  }
  confCol += 1; // Convert to 1-indexed for getRange
  compCol += 1;

  var conflicts = [];
  var active = crm.data.filter(function(c) { return c['Stage']==='Active'||c['Stage']==='Retainer'||c['Stage']==='Proposal'; });
  var cityMap = {};
  active.forEach(function(c) {
    String(c['Cities_In_Scope']||'').split(',').forEach(function(city) {
      var cl = city.trim().toLowerCase(); if (!cl) return;
      if (!cityMap[cl]) cityMap[cl] = [];
      cityMap[cl].push(c['Client_ID'] + ' (' + c['Brand_Name'] + ')');
    });
  });
  active.forEach(function(client) {
    var conflicting = [];
    String(client['Cities_In_Scope']||'').split(',').forEach(function(city) {
      var cl = city.trim().toLowerCase();
      (cityMap[cl]||[]).filter(function(id) { return !id.startsWith(client['Client_ID']); }).forEach(function(otherId) {
        var other = active.find(function(c) { return otherId.startsWith(c['Client_ID']); });
        if (other && other['Category'] === client['Category']) conflicting.push(otherId + ' in ' + city.trim());
      });
    });
    if (conflicting.length > 0) {
      sheet.getRange(client._row, confCol).setValue('CONFLICT');
      sheet.getRange(client._row, compCol).setValue(conflicting.join('; '));
      conflicts.push(client['Brand_Name'] + ' ↔ ' + conflicting.join(', '));
    } else if (sheet.getRange(client._row, confCol).getValue() !== 'WAIVED') {
      sheet.getRange(client._row, confCol).setValue('CLEAR');
      sheet.getRange(client._row, compCol).setValue('');
    }
  });
  safeAlert(conflicts.length > 0 ? '⚠️ ' + conflicts.length + ' conflict(s):\n\n' + conflicts.join('\n') : '✅ No conflicts found.');
}


// ═══════════════════════════════════════════════════════════════
// MODULE 8: INVOICE GENERATOR
// v5.1 FIXES: no double lock release; invoice counter rolls over
// to 1 when the calendar year advances (INVOICE_YEAR auto-updates).
// ═══════════════════════════════════════════════════════════════

function generateInvoice(clientId) {
  var config = getConfig();
  var crm = sheetToObjects('CLIENT_CRM', 2);
  var finSheet = getSheetStrict('FINANCIALS');
  var finH = finSheet.getDataRange().getValues()[0];
  var client = crm.data.find(function(c) { return c['Client_ID'] === clientId; });
  if (!client) { safeAlert('❌ Client not found.'); return; }
  var lock = LockService.getScriptLock();
  try { lock.waitLock(10000); } catch (e) { safeAlert('❌ Lock failed.'); return; }
  var lockReleased = false;
  try {
    var cs = getSheetStrict('CONFIG'); var cd = cs.getDataRange().getValues();
    var prefix='INV', curYear=new Date().getFullYear(), storedYear=curYear, counter=1, counterRow=-1, yearRow=-1;
    for (var i=1;i<cd.length;i++) {
      if (cd[i][0]==='INVOICE_PREFIX') prefix=cd[i][1]||'INV';
      if (cd[i][0]==='INVOICE_YEAR') { storedYear=parseInt(cd[i][1])||curYear; yearRow=i+1; }
      if (cd[i][0]==='INVOICE_COUNTER') { counter=(parseInt(cd[i][1])||0)+1; counterRow=i+1; }
    }
    // v5.1: year rollover — restart numbering each calendar year
    if (storedYear !== curYear) {
      counter = 1;
      if (yearRow > 0) cs.getRange(yearRow, 2).setValue(curYear);
    }
    var invNo = prefix+'-'+curYear+'-'+String(counter).padStart(3,'0');
    if (counterRow > 0) cs.getRange(counterRow, 2).setValue(counter);
    SpreadsheetApp.flush(); lock.releaseLock(); lockReleased = true;
    var amount = parseFloat(client['Contract_Value'])||0;
    var gst = Math.round(amount*0.18); var total = amount + gst;
    var doc = DocumentApp.create('Invoice_'+invNo+'_'+client['Brand_Name']);
    var body = doc.getBody();
    body.appendParagraph(config.FIRM_NAME||'Your Consultancy').setHeading(DocumentApp.ParagraphHeading.HEADING1).setAlignment(DocumentApp.HorizontalAlignment.CENTER);
    if (config.FIRM_GSTIN) body.appendParagraph('GSTIN: '+config.FIRM_GSTIN).setAlignment(DocumentApp.HorizontalAlignment.CENTER);
    body.appendHorizontalRule();
    body.appendParagraph('TAX INVOICE').setHeading(DocumentApp.ParagraphHeading.HEADING2);
    body.appendParagraph('Invoice: '+invNo+' | Date: '+Utilities.formatDate(new Date(),TZ,'dd MMM yyyy'));
    body.appendParagraph('Bill To: '+client['Brand_Name']);
    var table = body.appendTable([['Description','Amount'],[client['Service_Type']||'Consulting','₹'+amount.toLocaleString('en-IN')],['CGST 9%','₹'+Math.round(gst/2).toLocaleString('en-IN')],['SGST 9%','₹'+Math.round(gst/2).toLocaleString('en-IN')],['TOTAL','₹'+total.toLocaleString('en-IN')]]);
    for (var c=0;c<2;c++) { table.getRow(0).getCell(c).setBackgroundColor('#2C1E08'); table.getRow(0).getCell(c).editAsText().setForegroundColor('#FFFFFF').setBold(true); }
    if (config.FIRM_BANK_NAME) body.appendParagraph('Bank: '+config.FIRM_BANK_NAME);
    if (config.FIRM_UPI_ID) body.appendParagraph('UPI: '+config.FIRM_UPI_ID);
    doc.saveAndClose();
    var pdf = DriveApp.getFileById(doc.getId()).getAs(MimeType.PDF);
    if (client['Contact_Email'])
      MailApp.sendEmail({ to: client['Contact_Email'], cc: config.YOUR_EMAIL||'',
        subject: 'Invoice '+invNo, body: 'Please find attached invoice '+invNo+'.\nAmount: ₹'+total.toLocaleString('en-IN'), attachments: [pdf.setName(invNo+'.pdf')] });
    var nr = new Array(finH.length).fill('');
    safeSetCol(nr,finH,'Invoice_ID',invNo); safeSetCol(nr,finH,'Client_ID',clientId);
    safeSetCol(nr,finH,'Brand_Name',client['Brand_Name']); safeSetCol(nr,finH,'Invoice_Date',new Date());
    safeSetCol(nr,finH,'Amount_Ex_GST',amount); safeSetCol(nr,finH,'GST_18pct',gst);
    safeSetCol(nr,finH,'Total_Incl_GST',total); safeSetCol(nr,finH,'Payment_Status','Pending'); safeSetCol(nr,finH,'Type','Revenue');
    finSheet.appendRow(nr);
    safeAlert('✅ Invoice '+invNo+' generated! ₹'+total.toLocaleString('en-IN'));
  } catch (e) {
    if (!lockReleased) lock.releaseLock();  // v5.1: release only if still held
    throw e;
  }
}


// ═══════════════════════════════════════════════════════════════
// MODULE 9: CITY REPORT GENERATOR (DYNAMIC SCHEMA)
// v5.1: AI narrative via callGemini() — model no longer hardcoded
// ═══════════════════════════════════════════════════════════════

function generateCityReport(cityName) {
  var config = getConfig();
  if (!config.SLIDES_TEMPLATE_ID) { safeAlert('⚠️ SLIDES_TEMPLATE_ID not set.'); return; }

  var cityInfo = getCitySheet();
  var cityResult = sheetToObjects(cityInfo.sheetName, 2);

  var city = cityResult.data.find(function(c) { return c['City'] && c['City'].toString().toLowerCase() === cityName.toLowerCase(); });
  if (!city) { safeAlert('❌ "'+cityName+'" not found.'); return; }
  var compResult = sheetToObjects('COMPETITOR_DB', 2);
  var comps = compResult.data.filter(function(c) { return c['City'] && c['City'].toString().toLowerCase() === cityName.toLowerCase(); });
  var bestMonth = 'October';
  try {
    var sResult = sheetToObjects('SEASONALITY_DB', 2);
    var sd = sResult.data.filter(function(s) { return s['State']===city['State']; })
      .sort(function(a,b) { return (parseFloat(b['Launch_Score'])||0)-(parseFloat(a['Launch_Score'])||0); });
    if (sd.length > 0 && sd[0]['Month'])
      bestMonth = new Date(2025, parseInt(sd[0]['Month'])-1).toLocaleString('default',{month:'long'});
  } catch(e) {}
  var copy = DriveApp.getFileById(config.SLIDES_TEMPLATE_ID).makeCopy('City_Report_'+cityName+'_'+Utilities.formatDate(new Date(),TZ,'yyyy-MM'));
  var slides = SlidesApp.openById(copy.getId());
  var ceiVal = city[cityInfo.ceiHeader] || '';
  var rep = { '{{CITY}}':city['City']||'','{{STATE}}':city['State']||'','{{CEI_SCORE}}':ceiVal,
    '{{RECOMMENDATION}}':city['Recommendation']||'','{{TIER}}':city['Tier']||'','{{POPULATION}}':(city['Population_Lakh']||'')+'L',
    '{{INCOME}}':'₹'+(city['PerCapita_Income_K']||'')+'K','{{INTERNET_PCT}}':(city['Internet_Pct']||'')+'%',
    '{{REAL_ESTATE}}':'₹'+(city['RealEstate_Cost_SqFt']||'')+'/sqft','{{COMPETITOR_COUNT}}':comps.length,
    '{{BEST_MONTH}}':bestMonth,'{{DATE}}':Utilities.formatDate(new Date(),TZ,'dd MMM yyyy'),'{{FIRM_NAME}}':config.FIRM_NAME||'' };
  slides.getSlides().forEach(function(slide) { Object.keys(rep).forEach(function(k) { slide.replaceAllText(k, String(rep[k])); }); });
  var prompt = 'You are a senior retail expansion consultant. Write 250 words about '+city['City']+', '+city['State']+'. Pop '+city['Population_Lakh']+'L, income ₹'+city['PerCapita_Income_K']+'K, internet '+city['Internet_Pct']+'%, CEI '+ceiVal+'/10, '+city['Recommendation']+', '+comps.length+' competitors, best launch: '+bestMonth+'. Professional tone. No bullets.';
  var narrative = callGemini(config, prompt, 500, 0.7) || '[AI narrative unavailable]';
  slides.getSlides().forEach(function(slide) { slide.replaceAllText('{{AI_NARRATIVE}}', narrative); });
  slides.saveAndClose();
  safeAlert('✅ Report ready!\n📍 '+cityName+' | CEI: '+ceiVal+'\n🏢 '+comps.length+' competitors\n📅 Best: '+bestMonth+'\n\nhttps://docs.google.com/presentation/d/'+copy.getId()+'/edit');
}


// ═══════════════════════════════════════════════════════════════
// MODULE 10: MONTHLY BRIEF + P&L (DYNAMIC SCHEMA)
// ═══════════════════════════════════════════════════════════════

function sendMonthlyIntelligenceBrief() {
  var config = getConfig();
  var crm = sheetToObjects('CLIENT_CRM', 2);
  var subs = crm.data.filter(function(c) { return c['Subscription_Active']===true||c['Subscription_Active']==='TRUE'; });
  if (subs.length === 0) return;
  var cityInfo = getCitySheet();
  var cities = sheetToObjects(cityInfo.sheetName, 2);
  var top5 = cities.data.filter(function(c) { return c['Recommendation']&&c['Recommendation'].toString().includes('GO'); })
    .sort(function(a,b) { return (parseFloat(b[cityInfo.ceiHeader])||0)-(parseFloat(a[cityInfo.ceiHeader])||0); }).slice(0,5);
  var month = new Date().toLocaleString('default',{month:'long',year:'numeric'});
  var brief = '📊 BHARAT RETAIL INTELLIGENCE — '+month+'\n\n🏙️ TOP CITIES\n'+
    top5.map(function(c,i) { return (i+1)+'. '+c['City']+' (CEI: '+c[cityInfo.ceiHeader]+')'; }).join('\n')+'\n\n—\n'+(config.FIRM_NAME||'');
  subs.forEach(function(sub) {
    if (!sub['Contact_Email']) return;
    try { MailApp.sendEmail({ to:sub['Contact_Email'], subject:'📊 Retail Intelligence — '+month, body:'Dear '+(sub['Contact_Name']||'Team')+',\n\n'+brief, replyTo:config.YOUR_EMAIL||'' }); } catch(e) {}
  });
}

function monthlyPnLSummary() {
  var config = getConfig();
  var fin = sheetToObjects('FINANCIALS', 2);
  var now = new Date(); var ms = new Date(now.getFullYear(), now.getMonth(), 1);
  var mn = now.toLocaleString('default',{month:'long',year:'numeric'});
  var rev=0,gst=0,exp=0,col=0,pend=0;
  fin.data.forEach(function(r) {
    var d = new Date(r['Invoice_Date']); if (isNaN(d.getTime()) || d < ms) return;
    if (r['Type']==='Revenue') { rev+=parseFloat(r['Amount_Ex_GST'])||0; gst+=parseFloat(r['GST_18pct'])||0;
      if (r['Payment_Status']==='Paid') col+=parseFloat(r['Total_Incl_GST'])||0; else pend+=parseFloat(r['Total_Incl_GST'])||0;
    } else if (r['Type']==='Expense') { exp+=parseFloat(r['Amount_Ex_GST'])||0; }
  });
  var s = '💰 P&L — '+mn+'\n═══════════\n\nRevenue: ₹'+Math.round(rev).toLocaleString('en-IN')+
    '\nCollected: ₹'+Math.round(col).toLocaleString('en-IN')+'\nPending: ₹'+Math.round(pend).toLocaleString('en-IN')+
    '\nExpenses: ₹'+Math.round(exp).toLocaleString('en-IN')+'\nNet: ₹'+Math.round(rev-exp).toLocaleString('en-IN');
  safeAlert(s);
  if (config.YOUR_EMAIL) MailApp.sendEmail({to:config.YOUR_EMAIL, subject:'💰 P&L — '+mn, body:s});
}


// ═══════════════════════════════════════════════════════════════
// MODULE 16: COMPETITOR STORE SCRAPER (OPTIMIZED: Batch Write)
// ═══════════════════════════════════════════════════════════════

function menuScrapeCompetitors() {
  var ui = SpreadsheetApp.getUi();
  var br = ui.prompt('Scrape Competitor Stores','Enter brand or category:\n(e.g. "Nykaa", "beauty store")',ui.ButtonSet.OK_CANCEL);
  if (br.getSelectedButton()!==ui.Button.OK) return;
  var cr = ui.prompt('Scrape Competitor Stores','Enter city (or comma-separated):\n(e.g. "Mumbai" or "Mumbai, Pune")',ui.ButtonSet.OK_CANCEL);
  if (cr.getSelectedButton()!==ui.Button.OK) return;
  var brand = br.getResponseText().trim();
  var cities = cr.getResponseText().trim().split(',').map(function(c){return c.trim();});
  var total = 0, errors = [];

  var compSheet = getSheetStrict('COMPETITOR_DB');
  var compH = compSheet.getDataRange().getValues()[0];
  var ed = compSheet.getDataRange().getValues();
  var ek = {};
  for (var i = 2; i < ed.length; i++) {
    ek[String(ed[i][0]).toLowerCase().substring(0,30) + '|' + String(ed[i][2]).toLowerCase()] = true;
  }

  var allNewRows = [];
  cities.forEach(function(city) {
    try {
      var cityRows = scrapeStoresForCity(brand, city, compH, ek);
      allNewRows = allNewRows.concat(cityRows);
      total += cityRows.length;
    } catch (e) { errors.push(city+': '+e.message); }
  });

  if (allNewRows.length > 0) {
    compSheet.getRange(compSheet.getLastRow() + 1, 1, allNewRows.length, compH.length).setValues(allNewRows);
  }

  var msg = '✅ Scrape complete!\n\n"'+brand+'" in '+cities.join(', ')+'\nStores found: '+total;
  if (errors.length) msg += '\n\n⚠️ Errors:\n'+errors.join('\n');
  ui.alert(msg);
}

function scrapeStoresForCity(query, city, compH, ek) {
  var config = getConfig();
  var apiKey = config.GOOGLE_MAPS_API_KEY;
  if (!apiKey) throw new Error('GOOGLE_MAPS_API_KEY not set in CONFIG');

  var newRows = [];
  var npt = null;

  for (var page = 0; page < 3; page++) {
    var requestBody = { textQuery: query + ' in ' + city + ', India', languageCode: 'en', regionCode: 'IN', pageSize: 20 };
    if (npt) requestBody.pageToken = npt;
    var fieldMask = 'places.id,places.displayName,places.formattedAddress,places.location,places.rating,places.userRatingCount,places.priceLevel,places.businessStatus,places.regularOpeningHours,places.websiteUri,places.googleMapsUri,places.primaryType,places.editorialSummary,nextPageToken';

    var response = safeFetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'post', contentType: 'application/json',
      headers: { 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': fieldMask },
      payload: JSON.stringify(requestBody), muteHttpExceptions: true
    });

    if (!response) break;
    var data = JSON.parse(response.getContentText());
    if (data.error) { Logger.log('Places API: ' + JSON.stringify(data.error)); break; }
    var results = data.places || [];
    if (results.length === 0) break;

    results.forEach(function(place) {
      var name = place.displayName ? place.displayName.text : '';
      var addr = place.formattedAddress || '';
      var dk = name.toLowerCase().substring(0,30) + '|' + city.toLowerCase();
      if (ek[dk]) return;
      ek[dk] = true;

      var lat = place.location ? place.location.latitude : '';
      var lng = place.location ? place.location.longitude : '';
      var parts = addr.split(',');
      var locality = parts.length >= 3 ? parts[parts.length-3].trim() : '';
      var pin = (addr.match(/\b(\d{6})\b/) || [])[1] || '';
      var reviewCount = place.userRatingCount || 0;
      var tier = 'Local';
      if (reviewCount > 1000) tier = 'National'; else if (reviewCount > 200) tier = 'Regional';
      var fmt = 'Standalone'; var al = addr.toLowerCase();
      if (al.includes('mall') || al.includes('plaza') || al.includes('city centre')) fmt = 'Mall';
      else if (al.includes('road') || al.includes('street') || al.includes('marg')) fmt = 'High Street';

      var priceLevel = place.priceLevel || '';
      if (priceLevel.includes('INEXPENSIVE')) priceLevel = 'Budget';
      else if (priceLevel.includes('MODERATE')) priceLevel = 'Mid-range';
      else if (priceLevel.includes('EXPENSIVE') && !priceLevel.includes('VERY')) priceLevel = 'Premium';
      else if (priceLevel.includes('VERY_EXPENSIVE')) priceLevel = 'Luxury';
      else priceLevel = '';

      var bizStatus = place.businessStatus || '';
      if (bizStatus === 'OPERATIONAL') bizStatus = 'Open';
      else if (bizStatus === 'CLOSED_TEMPORARILY') bizStatus = 'Temp Closed';
      else if (bizStatus === 'CLOSED_PERMANENTLY') bizStatus = 'Permanently Closed';

      var hours = '';
      if (place.regularOpeningHours && place.regularOpeningHours.weekdayDescriptions)
        hours = place.regularOpeningHours.weekdayDescriptions.join(' | ');

      var nr = new Array(compH.length).fill('');
      safeSetCol(nr, compH, 'Brand_Name', name); safeSetCol(nr, compH, 'Category', query);
      safeSetCol(nr, compH, 'City', city); safeSetCol(nr, compH, 'Locality', locality);
      safeSetCol(nr, compH, 'Pincode', pin); safeSetCol(nr, compH, 'Latitude', lat);
      safeSetCol(nr, compH, 'Longitude', lng); safeSetCol(nr, compH, 'Store_Format', fmt);
      safeSetCol(nr, compH, 'Chain_Tier', tier); safeSetCol(nr, compH, 'Source', 'Places API (New)');
      safeSetCol(nr, compH, 'Date_Discovered', new Date()); safeSetCol(nr, compH, 'Alert_Sent', false);
      safeSetCol(nr, compH, 'Rating', place.rating || ''); safeSetCol(nr, compH, 'Review_Count', reviewCount);
      safeSetCol(nr, compH, 'Price_Level', priceLevel); safeSetCol(nr, compH, 'Business_Status', bizStatus);
      safeSetCol(nr, compH, 'Opening_Hours', hours); safeSetCol(nr, compH, 'Website', place.websiteUri || '');
      safeSetCol(nr, compH, 'Maps_Link', place.googleMapsUri || '');
      safeSetCol(nr, compH, 'Primary_Type', (place.primaryType || '').replace(/_/g, ' '));
      safeSetCol(nr, compH, 'Description', place.editorialSummary ? place.editorialSummary.text : '');

      newRows.push(nr);
    });
    npt = data.nextPageToken || null;
    if (!npt) break;
    Utilities.sleep(500);
  }
  return newRows;
}


// ═══════════════════════════════════════════════════════════════
// MODULE 17: BULK CITY SCANNER (TRUE AUTOMATION: Triggers)
// ═══════════════════════════════════════════════════════════════

function menuBulkScanInit() {
  var ui = SpreadsheetApp.getUi();
  var config = getConfig();
  if (!config.GOOGLE_MAPS_API_KEY) { ui.alert('❌ GOOGLE_MAPS_API_KEY not set.'); return; }

  var qr = ui.prompt('Bulk Scan', 'Enter brand or category to scan ALL cities:', ui.ButtonSet.OK_CANCEL);
  if (qr.getSelectedButton() !== ui.Button.OK) return;
  var query = qr.getResponseText().trim();

  var cityInfo = getCitySheet();
  var cd = cityInfo.sheet.getDataRange().getValues();
  var h = cd[0];
  var cityCol = h.indexOf('City');
  var cities = [];
  for (var r = 1; r < cd.length; r++) { if (cd[r][cityCol]) cities.push(cd[r][cityCol]); }

  if (!cities.length) { ui.alert('❌ No cities found in ' + cityInfo.sheetName); return; }
  if (ui.alert('Scan "' + query + '" across ' + cities.length + ' cities?\nThis will run in the background to prevent timeouts.\nYou will get an email when it finishes.', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;

  var props = PropertiesService.getScriptProperties();
  var initialState = { query: query, cities: cities, currentIndex: 0, totalFound: 0, resultsLog: [] };
  props.setProperty('BULK_SCAN_STATE', JSON.stringify(initialState));

  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'processBulkScanBatch') ScriptApp.deleteTrigger(t);
  });

  ui.alert('🚀 Scan started! You can close this sheet. Check your email later for the final report.');
  processBulkScanBatch();
}

function processBulkScanBatch() {
  var props = PropertiesService.getScriptProperties();
  var stateStr = props.getProperty('BULK_SCAN_STATE');
  if (!stateStr) return;

  var state = JSON.parse(stateStr);
  var cities = state.cities;
  var query = state.query;
  var currentIndex = state.currentIndex;
  var totalFound = state.totalFound;
  var resultsLog = state.resultsLog;

  var startTime = Date.now();
  var MAX_EXECUTION_TIME = 4.5 * 60 * 1000;

  var compSheet = getSheetStrict('COMPETITOR_DB');
  var compH = compSheet.getDataRange().getValues()[0];
  var ed = compSheet.getDataRange().getValues();
  var ek = {};
  for (var i = 2; i < ed.length; i++) {
    ek[String(ed[i][0]).toLowerCase().substring(0,30) + '|' + String(ed[i][2]).toLowerCase()] = true;
  }

  while (currentIndex < cities.length) {
    if (Date.now() - startTime > MAX_EXECUTION_TIME) {
      state.currentIndex = currentIndex;
      state.totalFound = totalFound;
      state.resultsLog = resultsLog;
      props.setProperty('BULK_SCAN_STATE', JSON.stringify(state));
      ScriptApp.newTrigger('processBulkScanBatch').timeBased().after(60 * 1000).create();
      return;
    }

    var city = cities[currentIndex];
    try {
      var newRows = scrapeStoresForCity(query, city, compH, ek);
      if (newRows && newRows.length > 0) {
        compSheet.getRange(compSheet.getLastRow() + 1, 1, newRows.length, compH.length).setValues(newRows);
      }
      totalFound += (newRows ? newRows.length : 0);
      resultsLog.push(city + ': ' + (newRows ? newRows.length : 0));
    } catch(e) { resultsLog.push(city + ': ERROR (' + e.message + ')'); }

    currentIndex++;
    if (currentIndex < cities.length) Utilities.sleep(2000);
  }

  props.deleteProperty('BULK_SCAN_STATE');
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'processBulkScanBatch') ScriptApp.deleteTrigger(t);
  });

  var config = getConfig();
  if (config.YOUR_EMAIL) {
    MailApp.sendEmail({
      to: config.YOUR_EMAIL, subject: '✅ Bulk Scan Complete: ' + query,
      body: 'Your background bulk scan has finished.\n\nQuery: ' + query + '\nCities Scanned: ' + cities.length + '\nTotal Stores Added: ' + totalFound + '\n\nCity Breakdown:\n' + resultsLog.join('\n')
    });
  }
}


// ═══════════════════════════════════════════════════════════════
// MODULE 18: GEOCODER (OPTIMIZED: Time Guardrails + Batch Write)
// ═══════════════════════════════════════════════════════════════

function geocodeOptimized() {
  var config = getConfig();
  if (!config.GOOGLE_MAPS_API_KEY) { safeAlert('❌ GOOGLE_MAPS_API_KEY not set.'); return; }

  var cs = getSheetStrict('COMPETITOR_DB');
  var fullRange = cs.getDataRange();
  var data = fullRange.getValues();
  var h = data[0];
  var latI = h.indexOf('Latitude');
  var lngI = h.indexOf('Longitude');
  var cityI = h.indexOf('City');
  var locI = h.indexOf('Locality');
  var brI = h.indexOf('Brand_Name');

  var geo = 0, skip = 0;
  var START_TIME = Date.now();
  var MAX_EXECUTION_TIME = 4.5 * 60 * 1000;
  var timeLimitReached = false;

  for (var r = 1; r < data.length; r++) {
    if (Date.now() - START_TIME > MAX_EXECUTION_TIME) { timeLimitReached = true; break; }
    if (data[r][latI] && !isNaN(parseFloat(data[r][latI]))) continue;

    var parts = [];
    if (data[r][brI]) parts.push(data[r][brI]);
    if (data[r][locI]) parts.push(data[r][locI]);
    if (data[r][cityI]) parts.push(data[r][cityI]);
    parts.push('India');

    if (parts.length <= 2) { skip++; continue; }

    try {
      var resp = safeFetch('https://maps.googleapis.com/maps/api/geocode/json?address=' + encodeURIComponent(parts.join(', ')) + '&key=' + config.GOOGLE_MAPS_API_KEY + '&region=in');
      if (!resp) { skip++; continue; }
      var res = JSON.parse(resp.getContentText());
      if (res.status === 'OK' && res.results.length > 0) {
        data[r][latI] = res.results[0].geometry.location.lat;
        data[r][lngI] = res.results[0].geometry.location.lng;
        geo++;
      } else { skip++; }
      Utilities.sleep(200);
    } catch(e) { skip++; }
  }

  fullRange.setValues(data);

  if (timeLimitReached) {
    safeAlert('⚠️ Time limit approaching.\n\nPaused gracefully after geocoding ' + geo + ' locations.\nRun "Geocode Missing Coordinates" again to resume.');
  } else {
    safeAlert('✅ Geocode complete!\n\nNew locations geocoded: ' + geo + '\nSkipped/Failed: ' + skip);
  }
}


// ═══════════════════════════════════════════════════════════════
// MODULE 19: 99ACRES RENTAL MONITOR
// ═══════════════════════════════════════════════════════════════

function menuSetupRentalMonitor() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ms = ss.getSheetByName('RENTAL_MONITORS');
  if (!ms) {
    ms = ss.insertSheet('RENTAL_MONITORS');
    ms.getRange(1,1,1,8).setValues([['City','Locality','Search_URL','Client_ID','Max_Rent_SqFt','Last_Count','Last_Checked','Status']]);
    ms.getRange(1,1,1,8).setFontWeight('bold').setBackground('#8B3A1E').setFontColor('#FFFFFF');
  }
  safeAlert('📋 RENTAL MONITOR\n\n1. Go to 99acres.com → Commercial → Rent\n2. Search your city/locality + apply filters\n3. Copy the URL\n4. Paste into RENTAL_MONITORS column C\n5. Fill City (A) and Locality (B)\n\nChecks every Wednesday 9 AM.');
}

function menuCheckRentals() { checkRentalMonitors(); safeAlert('✅ Rental check complete.'); }

function checkRentalMonitors() {
  var config = getConfig();
  var ms = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('RENTAL_MONITORS');
  if (!ms) return;
  var data = ms.getDataRange().getValues();
  if (data.length <= 1) return;

  var alerts = [];

  for (var r = 1; r < data.length; r++) {
    var city = data[r][0], locality = data[r][1], url = String(data[r][2]).trim();
    var lastCount = parseInt(data[r][5]) || 0;

    if (!url || !url.startsWith('http')) continue;

    try {
      var options = {
        muteHttpExceptions: true, followRedirects: true,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.5'
        }
      };

      var resp = safeFetch(url, options);

      if (!resp || resp.getResponseCode() === 403) {
        ms.getRange(r + 1, 8).setValue('BLOCKED/403 - Retaining old data');
        continue;
      }

      var html = resp.getContentText();
      var count = 0;

      if (html.includes('captcha') || html.includes('Cloudflare')) {
        ms.getRange(r + 1, 8).setValue('CAPTCHA HIT - Retaining old data');
        continue;
      }

      var mJson = html.match(/"totalCount"\s*:\s*(\d+)/i) || html.match(/"numberOfItems"\s*:\s*(\d+)/i);
      var mHtml = html.match(/(\d+)\s*results?\s*found/i) || html.match(/of\s+(\d+)\s+properties/i) || html.match(/(\d+)\s*properties/i);

      if (mJson) { count = parseInt(mJson[1]); }
      else if (mHtml) { count = parseInt(mHtml[1]); }

      ms.getRange(r + 1, 6).setValue(count);
      ms.getRange(r + 1, 7).setValue(new Date());

      if (count > lastCount && lastCount > 0) {
        ms.getRange(r + 1, 8).setValue('NEW: +' + (count - lastCount));
        alerts.push({city: city, locality: locality, newCount: count - lastCount, total: count, url: url});
      } else if (lastCount === 0) {
        ms.getRange(r + 1, 8).setValue('BASELINE: ' + count);
      } else {
        ms.getRange(r + 1, 8).setValue('No change (' + count + ')');
      }

      Utilities.sleep(2000 + Math.random() * 2000);
    } catch(e) { ms.getRange(r + 1, 8).setValue('ERROR: ' + e.message); }
  }

  if (alerts.length > 0 && config.YOUR_EMAIL) {
    MailApp.sendEmail({
      to: config.YOUR_EMAIL, subject: '🏢 ' + alerts.length + ' rental alerts',
      body: alerts.map(function(a){ return '📍 ' + a.city + '/' + a.locality + ': +' + a.newCount + ' new\n   ' + a.url; }).join('\n\n')
    });
  }
}


// ═══════════════════════════════════════════════════════════════
// MODULE 20: D2C CATEGORY SCANNER
// ═══════════════════════════════════════════════════════════════

function menuD2CCategoryScan() {
  var ui = SpreadsheetApp.getUi();
  var cr = ui.prompt('D2C Category Scan','Enter category:\n(e.g. "beauty skincare", "food snacks")',ui.ButtonSet.OK_CANCEL);
  if (cr.getSelectedButton()!==ui.Button.OK) return;
  var category = cr.getResponseText().trim();
  var queries = [category+' brand funding India 2025 2026',category+' D2C startup Series A India',
    category+' brand offline store expansion India',category+' brand raises crore India'];
  var pSheet = getSheetStrict('PROSPECTS');
  var pH = pSheet.getDataRange().getValues()[0];
  var ed = pSheet.getDataRange().getValues();
  var existing = [];
  for (var i=2;i<ed.length;i++) { if (ed[i][0]) existing.push(String(ed[i][0]).substring(0,20).toLowerCase()); }
  var found = [];
  queries.forEach(function(q) {
    try {
      var resp = safeFetch('https://news.google.com/rss/search?q='+encodeURIComponent(q)+'&hl=en-IN&gl=IN&ceid=IN:en');
      if (!resp) return;
      var doc; try{doc=XmlService.parse(resp.getContentText());}catch(e){return;}
      var ch = doc.getRootElement().getChild('channel'); if (!ch) return;
      ch.getChildren('item').slice(0,8).forEach(function(item) {
        var title=item.getChildText('title')||'';var link=item.getChildText('link')||'';var c=title.toLowerCase();
        var hasFund=c.includes('funding')||c.includes('raise')||c.includes('series')||c.includes('seed')||c.includes('crore');
        var hasExp=c.includes('store')||c.includes('offline')||c.includes('expansion')||c.includes('retail');
        if (!hasFund&&!hasExp) return;
        var readiness=4;
        if (c.match(/series [bc]/i)) readiness=9; else if (c.match(/series a/i)) readiness=7; else if (c.includes('seed')) readiness=5;
        if (hasExp) readiness=Math.min(10,readiness+1);
        var cr2=c.match(/₹?\s*(\d+)\s*cr/i);
        var stage=c.match(/series c/i)?'Series C':c.match(/series b/i)?'Series B':c.match(/series a/i)?'Series A':c.includes('seed')?'Seed':'?';
        var cities=[]; try{cities=detectCities(title);}catch(e){}
        var clean=title.substring(0,60);
        if (existing.some(function(n){return clean.toLowerCase().includes(n);})) return;
        found.push({name:clean,category:category,stage:stage,amount:cr2?cr2[1]+'Cr':'?',readiness:readiness,
          priority:readiness>=8?'Hot 🔥':readiness>=6?'Warm':'Watch',cities:cities.join(', '),link:link});
        existing.push(clean.substring(0,20).toLowerCase());
      });
      Utilities.sleep(600);
    } catch(e) {}
  });
  var unique=[],seen={};
  found.forEach(function(f){var k=f.name.substring(0,25).toLowerCase();if(!seen[k]){seen[k]=true;unique.push(f);}});
  unique.forEach(function(p) {
    var nr=new Array(pH.length).fill('');
    safeSetCol(nr,pH,'Brand_Name',p.name);safeSetCol(nr,pH,'Category',p.category);
    safeSetCol(nr,pH,'Funding_Stage',p.stage);safeSetCol(nr,pH,'Funding_Amount_Cr',p.amount);
    safeSetCol(nr,pH,'Expansion_Readiness',p.readiness);safeSetCol(nr,pH,'Priority_Flag',p.priority);
    safeSetCol(nr,pH,'Outreach_Status','Not Started');safeSetCol(nr,pH,'Target_Cities_Likely',p.cities);
    safeSetCol(nr,pH,'Source','D2C Category Scan');safeSetCol(nr,pH,'Notes',p.link);
    pSheet.appendRow(nr);
  });
  var config = getConfig();
  if (unique.length>0&&config.YOUR_EMAIL)
    MailApp.sendEmail({to:config.YOUR_EMAIL,subject:'🔍 D2C Scan: '+unique.length+' in "'+category+'"',
      body:unique.map(function(p){return '• '+p.priority+' '+p.name+' ('+p.stage+')';}).join('\n')});
  ui.alert('✅ "'+category+'": '+unique.length+' brands found\nAdded to PROSPECTS.');
}


// ═══════════════════════════════════════════════════════════════
// MODULE 21: JOB POSTING MONITOR (DYNAMIC ROUTED)
// ═══════════════════════════════════════════════════════════════

var JOB_QUERIES = [
  '"retail expansion" D2C India hiring','"store operations" beauty OR wellness India',
  '"offline expansion" brand India role','"head of retail" D2C startup India',
  '"area manager" "new stores" D2C India','"franchise manager" D2C brand India'
];

function weeklyJobMonitor() {
  var config = getConfig();
  var pSheet = getSheetStrict('PROSPECTS');
  var pH = pSheet.getDataRange().getValues()[0];
  var ed = pSheet.getDataRange().getValues();
  var existing = [];
  for (var i=2;i<ed.length;i++) { if (ed[i][0]) existing.push(String(ed[i][0]).substring(0,25).toLowerCase()); }
  var found = [];

  var baseUrl = getDynamicEndpoint('PROSPECTS', 'https://news.google.com/rss/search?q=');

  JOB_QUERIES.forEach(function(q) {
    try {
      var resp = safeFetch(baseUrl + encodeURIComponent(q) + '&hl=en-IN&gl=IN&ceid=IN:en');
      if (!resp) return;
      var doc; try{doc=XmlService.parse(resp.getContentText());}catch(e){return;}
      var ch = doc.getRootElement().getChild('channel'); if (!ch) return;
      ch.getChildren('item').slice(0,5).forEach(function(item) {
        var title=item.getChildText('title')||'';var link=item.getChildText('link')||'';var c=title.toLowerCase();
        var hasJob=c.includes('hiring')||c.includes('hire')||c.includes('appoints')||c.includes('head of')||c.includes('manager')||c.includes('joins');
        var hasRetail=c.includes('retail')||c.includes('store')||c.includes('offline')||c.includes('franchise');
        if (!hasJob&&!hasRetail) return;
        var readiness=6;
        if (c.includes('head of retail')||c.includes('vp retail')) readiness=9;
        else if (c.includes('expansion manager')||c.includes('franchise')) readiness=8;
        else if (c.includes('store manager')||c.includes('area manager')) readiness=7;
        var clean=title.substring(0,60);
        if (existing.some(function(n){return clean.toLowerCase().includes(n);})) return;
        var cities=[]; try{cities=detectCities(title);}catch(e){}
        found.push({name:clean,readiness:readiness,priority:readiness>=8?'Hot 🔥':readiness>=6?'Warm':'Watch',cities:cities.join(', '),link:link});
        existing.push(clean.substring(0,25).toLowerCase());
      });
      Utilities.sleep(500);
    } catch(e){}
  });
  var unique=[],seen={};
  found.forEach(function(f){var k=f.name.substring(0,25).toLowerCase();if(!seen[k]){seen[k]=true;unique.push(f);}});
  unique.forEach(function(p) {
    var nr=new Array(pH.length).fill('');
    safeSetCol(nr,pH,'Brand_Name',p.name);safeSetCol(nr,pH,'Category','Hiring Signal');
    safeSetCol(nr,pH,'Funding_Stage','Hiring for Retail');safeSetCol(nr,pH,'Expansion_Readiness',p.readiness);
    safeSetCol(nr,pH,'Priority_Flag',p.priority);safeSetCol(nr,pH,'Outreach_Status','Not Started');
    safeSetCol(nr,pH,'Target_Cities_Likely',p.cities);safeSetCol(nr,pH,'Source','Dynamic Job Monitor');safeSetCol(nr,pH,'Notes',p.link);
    pSheet.appendRow(nr);
  });
  if (unique.length>0&&config.YOUR_EMAIL)
    MailApp.sendEmail({to:config.YOUR_EMAIL,subject:'💼 '+unique.length+' D2C brands hiring retail roles',
      body:unique.map(function(p){return p.priority+' '+p.name+'\n   '+p.link;}).join('\n\n')});
}


// ═══════════════════════════════════════════════════════════════
// MODULE 22: RIVAL PROSPECT GENERATOR
// ═══════════════════════════════════════════════════════════════

function menuSetupRivals() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var rs = ss.getSheetByName('COMP_RIVALS');
  if (!rs) {
    rs = ss.insertSheet('COMP_RIVALS');
    rs.getRange(1,1,1,7).setValues([['Brand_Tracked','Category','Rival_1','Rival_2','Rival_3','Rival_4','Rival_5']]);
    rs.getRange(1,1,1,7).setFontWeight('bold').setBackground('#5B3A7A').setFontColor('#FFFFFF');
    var rivals = [
      ['Nykaa','Beauty','Sugar Cosmetics','Purplle','Tira (Reliance)','Sephora','Shoppers Stop Beauty'],
      ['Mamaearth','Beauty','Plum','WOW Skin Science','mCaffeine','Dot & Key','Minimalist'],
      ['Lenskart','Eyewear','Titan Eye Plus','Specsmakers','CoolWinks','John Jacobs','GKB Opticals'],
      ['CaratLane','Jewellery','GIVA','BlueStone','Tanishq','Melorra','Mia by Tanishq'],
      ['Chaayos','QSR','Chai Sutta Bar','Tea Trails','Chai Point','MBA Chai Wala','Kulhad Chai'],
      ['Cult.fit','Fitness','Gold\'s Gym','Anytime Fitness','Talwalkars','The Tribe','JERAI Fitness'],
      ['Bewakoof','Fashion','The Souled Store','Snitch','Urbanic','RARE Rabbit','Campus Sutra'],
      ['Forest Essentials','Luxury Ayurveda','Kama Ayurveda','Just Herbs','Biotique','Auravedic','Shesha Naturals'],
      ['Boat','Electronics','Noise','Fire-Boltt','Boult Audio','Mivi','CrossBeats'],
      ['The Sleep Company','Home','Wakefit','Sleepyhead','Duroflex','Kurlon','SleepyCat'],
      ['Apollo Pharmacy','Pharmacy','MedPlus','Wellness Forever','Netmeds','1mg','Frank Ross'],
    ];
    for (var i=0;i<rivals.length;i++) rs.getRange(i+2,1,1,rivals[i].length).setValues([rivals[i]]);
  }
  safeAlert('✅ COMP_RIVALS — 11 rival maps loaded!\n\nWhen Competitor Radar detects a brand expanding,\nit auto-creates prospects from their rivals.');
}

function generateRivalProspects(movedBrand, city) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var rs = ss.getSheetByName('COMP_RIVALS');
  if (!rs) return [];
  var data = rs.getDataRange().getValues();
  var prospects = [];
  for (var r=1;r<data.length;r++) {
    var tracked = String(data[r][0]).toLowerCase();
    if (tracked.includes(movedBrand.toLowerCase()) || movedBrand.toLowerCase().includes(tracked)) {
      var category = data[r][1];
      for (var c=2;c<data[r].length;c++) {
        var rival = String(data[r][c]).trim();
        if (rival) prospects.push({brand:rival,category:category,reason:movedBrand+' entered '+city,city:city});
      }
      break;
    }
  }
  if (prospects.length===0) return [];
  var pSheet = getSheetStrict('PROSPECTS');
  var pH = pSheet.getDataRange().getValues()[0];
  var ed = pSheet.getDataRange().getValues();
  var existing = [];
  for (var i=2;i<ed.length;i++) { if (ed[i][0]) existing.push(String(ed[i][0]).toLowerCase()+'|'+(ed[i][pH.indexOf('Target_Cities_Likely')]||'').toString().toLowerCase()); }
  var added = [];
  prospects.forEach(function(p) {
    var key = p.brand.toLowerCase()+'|'+p.city.toLowerCase();
    if (existing.indexOf(key)>=0) return;
    existing.push(key);
    var nr = new Array(pH.length).fill('');
    safeSetCol(nr,pH,'Brand_Name',p.brand);safeSetCol(nr,pH,'Category',p.category);
    safeSetCol(nr,pH,'Funding_Stage','Rival Response');safeSetCol(nr,pH,'Expansion_Readiness',8);
    safeSetCol(nr,pH,'Priority_Flag','Hot 🔥');safeSetCol(nr,pH,'Outreach_Status','Not Started');
    safeSetCol(nr,pH,'Target_Cities_Likely',p.city);safeSetCol(nr,pH,'Source','Rival: '+p.reason);
    pSheet.appendRow(nr); added.push(p);
  });
  return added;
}


// ═══════════════════════════════════════════════════════════════
// MODULE 23: 2026 DEMOGRAPHIC PROJECTION ENGINE
// CG-006: idempotent — writes to Pop_2026_Projected
// ═══════════════════════════════════════════════════════════════

function menuProject2026Population() {
  var ui = SpreadsheetApp.getUi();

  // Official MoHFW Growth Multipliers (Census 2011 → 2026 projected)
  var stateMultipliers = {
    'delhi': 1.319, 'bihar': 1.258, 'uttar pradesh': 1.221, 'haryana': 1.203,
    'gujarat': 1.184, 'rajasthan': 1.175, 'madhya pradesh': 1.172, 'maharashtra': 1.151,
    'karnataka': 1.124, 'telangana': 1.115, 'andhra pradesh': 1.102, 'west bengal': 1.098,
    'tamil nadu': 1.085, 'kerala': 1.052, 'punjab': 1.091, 'chhattisgarh': 1.180,
    'jharkhand': 1.160, 'odisha': 1.100, 'uttarakhand': 1.140, 'assam': 1.150,
    'himachal': 1.090, 'jammu': 1.120, 'goa': 1.110, 'chandigarh': 1.150,
    'puducherry': 1.180, 'sikkim': 1.120, 'andaman': 1.100, 'mizoram': 1.150
  };

  var cityInfo = getCitySheet();
  var sheet = cityInfo.sheet;
  var range = sheet.getDataRange();
  var values = range.getValues();
  var headers = values[0];

  var stateIdx = headers.indexOf('State');
  var popIdx = headers.indexOf('Population_Lakh');

  if (stateIdx === -1 || popIdx === -1) {
    ui.alert('❌ Error: Headers "State" or "Population_Lakh" not found.');
    return;
  }

  // CG-006: Idempotent — write to separate column, never overwrite source data
  var projIdx = headers.indexOf('Pop_2026_Projected');
  if (projIdx === -1) {
    // Add the column if it doesn't exist
    var lastCol = headers.length;
    sheet.getRange(1, lastCol + 1).setValue('Pop_2026_Projected');
    projIdx = lastCol;
    // Re-read values with new column
    range = sheet.getDataRange();
    values = range.getValues();
    headers = values[0];
  }

  var updatedCount = 0;

  for (var i = 1; i < values.length; i++) {
    var rawState = String(values[i][stateIdx]).toLowerCase().trim();
    var rawPop = values[i][popIdx];
    var currentPop = parseFloat(rawPop);
    if (isNaN(currentPop) || currentPop === 0) continue;

    var multi = 1.16; // National fallback

    for (var stateKey in stateMultipliers) {
      if (rawState.indexOf(stateKey) !== -1) {
        multi = stateMultipliers[stateKey];
        break;
      }
    }

    // Write to SEPARATE column — source Population_Lakh is never touched
    values[i][projIdx] = Number((currentPop * multi).toFixed(2));
    updatedCount++;
  }

  range.setValues(values);
  ui.alert('🚀 Projection Complete (IDEMPOTENT)\n\nCities Updated: ' + updatedCount +
    '\n\nResults in "Pop_2026_Projected" column.\nSource "Population_Lakh" is UNCHANGED.\nSafe to re-run anytime.');
}


// ═══════════════════════════════════════════════════════════════
// MODULE 24: ADVANCED AUTO-ENRICHMENT ENGINE V2.0 (TRIANGULATION)
// v5.1 FIXES: category prompt honors Cancel; fetchPlacesCount()
// migrated to Places API (New) — legacy textsearch is deprecated.
// ═══════════════════════════════════════════════════════════════

var STATE_MACRO_DB = {
  'maharashtra': { income: 309.3, internet: 72, literacy: 82.3, sex_ratio: 929, urban_pct: 0.45, d2c: 9, ondc: 8 },
  'delhi': { income: 459.4, internet: 85, literacy: 86.2, sex_ratio: 868, urban_pct: 0.97, d2c: 10, ondc: 9 },
  'karnataka': { income: 380.9, internet: 75, literacy: 75.4, sex_ratio: 973, urban_pct: 0.38, d2c: 9, ondc: 9 },
  'telangana': { income: 379.7, internet: 68, literacy: 66.5, sex_ratio: 988, urban_pct: 0.39, d2c: 8, ondc: 8 },
  'tamil nadu': { income: 315.2, internet: 65, literacy: 80.1, sex_ratio: 996, urban_pct: 0.48, d2c: 8, ondc: 7 },
  'gujarat': { income: 297.7, internet: 62, literacy: 78.0, sex_ratio: 919, urban_pct: 0.42, d2c: 7, ondc: 6 },
  'haryana': { income: 328.7, internet: 60, literacy: 75.6, sex_ratio: 879, urban_pct: 0.34, d2c: 8, ondc: 7 },
  'uttar pradesh': { income: 93.4, internet: 45, literacy: 67.7, sex_ratio: 912, urban_pct: 0.22, d2c: 5, ondc: 4 },
  'rajasthan': { income: 185.1, internet: 55, literacy: 66.1, sex_ratio: 928, urban_pct: 0.24, d2c: 6, ondc: 5 },
  'bihar': { income: 60.2, internet: 35, literacy: 61.8, sex_ratio: 918, urban_pct: 0.11, d2c: 3, ondc: 3 },
  'west bengal': { income: 163.5, internet: 48, literacy: 76.3, sex_ratio: 950, urban_pct: 0.31, d2c: 6, ondc: 5 },
  'kerala': { income: 282.9, internet: 80, literacy: 94.0, sex_ratio: 1084, urban_pct: 0.47, d2c: 7, ondc: 7 },
  'punjab': { income: 215.8, internet: 70, literacy: 75.8, sex_ratio: 895, urban_pct: 0.37, d2c: 7, ondc: 6 },
  'andhra pradesh': { income: 250.3, internet: 58, literacy: 67.0, sex_ratio: 993, urban_pct: 0.29, d2c: 6, ondc: 6 },
  'madhya pradesh': { income: 155.6, internet: 46, literacy: 69.3, sex_ratio: 931, urban_pct: 0.27, d2c: 5, ondc: 5 },
  'goa': { income: 555.5, internet: 82, literacy: 88.7, sex_ratio: 973, urban_pct: 0.62, d2c: 8, ondc: 7 },
  'assam': { income: 135.2, internet: 42, literacy: 72.2, sex_ratio: 958, urban_pct: 0.14, d2c: 4, ondc: 4 },
  'jharkhand': { income: 105.5, internet: 40, literacy: 66.4, sex_ratio: 948, urban_pct: 0.24, d2c: 4, ondc: 4 },
  'odisha': { income: 161.4, internet: 44, literacy: 72.9, sex_ratio: 979, urban_pct: 0.16, d2c: 4, ondc: 4 },
  'uttarakhand': { income: 255.4, internet: 55, literacy: 78.8, sex_ratio: 963, urban_pct: 0.30, d2c: 6, ondc: 5 },
  'chhattisgarh': { income: 152.3, internet: 41, literacy: 70.3, sex_ratio: 991, urban_pct: 0.23, d2c: 4, ondc: 4 },
  'himachal pradesh': { income: 245.2, internet: 61, literacy: 82.8, sex_ratio: 972, urban_pct: 0.10, d2c: 5, ondc: 4 },
  'jammu & kashmir': { income: 145.0, internet: 49, literacy: 67.2, sex_ratio: 889, urban_pct: 0.27, d2c: 5, ondc: 4 },
  'chandigarh': { income: 425.0, internet: 88, literacy: 86.0, sex_ratio: 818, urban_pct: 0.97, d2c: 9, ondc: 8 }
};

/**
 * v5.1: Migrated to Places API (New) searchText — the legacy
 * maps/api/place/textsearch endpoint is deprecated for new keys.
 */
function fetchPlacesCount(query, apiKey) {
  try {
    var response = UrlFetchApp.fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'post', contentType: 'application/json',
      headers: { 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': 'places.id' },
      payload: JSON.stringify({ textQuery: query, regionCode: 'IN', pageSize: 20 }),
      muteHttpExceptions: true
    });
    var json = JSON.parse(response.getContentText());
    if (json.places) return json.places.length;
    return 0;
  } catch(e) { return 0; }
}

function menuAutoEnrichCityMaster() {
  var ui = SpreadsheetApp.getUi();
  var config = getConfig();
  var apiKey = config.GOOGLE_MAPS_API_KEY;

  if (!apiKey) { ui.alert('❌ MAPS API KEY missing in CONFIG.'); return; }

  // BUG-014: Use getCitySheet() fallback pattern
  var cityInfo = getCitySheet();
  var sheet = cityInfo.sheet;
  var data = sheet.getDataRange().getValues();
  var headers = data[0];

  // Index Mapping
  var col = {
    City: headers.indexOf('City'), State: headers.indexOf('State'),
    Pop: headers.indexOf('Population_Lakh'), UrbanPop: headers.indexOf('Urban_Pop_Lakh'),
    Income: headers.indexOf('PerCapita_Income_K'), Internet: headers.indexOf('Internet_Pct'),
    Literacy: headers.indexOf('Literacy_Pct'), SexRatio: headers.indexOf('Sex_Ratio'),
    Lat: headers.indexOf('Latitude'), Lng: headers.indexOf('Longitude'),
    RetailScore: headers.indexOf('Organised_Retail_Score'),
    FootfallProxy: headers.indexOf('Footfall_Proxy_Index'),
    CompCount: headers.indexOf('Competitor_Count_Category'),
    Saturation: headers.indexOf('Competitive_Saturation')
  };

  // v5.1: honor Cancel on the category prompt
  var catResp = ui.prompt('Target Category', 'Enter the retail category to scan for competition (e.g., "Beauty", "QSR", "Apparel"):', ui.ButtonSet.OK_CANCEL);
  if (catResp.getSelectedButton() !== ui.Button.OK) return;
  var activeCategory = catResp.getResponseText().trim() || 'Retail';

  var updated = 0;

  for (var i = 1; i < data.length; i++) {
    var city = data[i][col.City];
    var state = data[i][col.State];
    if (!city || !state) continue;

    var rowUpdated = false;
    var stateKey = state.toString().toLowerCase().trim();
    var macro = STATE_MACRO_DB[stateKey];

    // 1. STATE MACRO INJECTION & URBAN MATH
    if (macro) {
      if (!data[i][col.Income] && col.Income >= 0) { data[i][col.Income] = macro.income; rowUpdated = true; }
      if (!data[i][col.Internet] && col.Internet >= 0) { data[i][col.Internet] = macro.internet; rowUpdated = true; }
      if (!data[i][col.Literacy] && col.Literacy >= 0) { data[i][col.Literacy] = macro.literacy; rowUpdated = true; }
      if (!data[i][col.SexRatio] && col.SexRatio >= 0) { data[i][col.SexRatio] = macro.sex_ratio; rowUpdated = true; }

      // Urban Population
      if (data[i][col.Pop] && col.UrbanPop >= 0 && !data[i][col.UrbanPop]) {
        data[i][col.UrbanPop] = (parseFloat(data[i][col.Pop]) * macro.urban_pct).toFixed(2);
        rowUpdated = true;
      }

      // 1b. Digital Proxies
      var cD2C = headers.indexOf('D2C_Order_Index');
      var cONDC = headers.indexOf('ONDC_Adoption_Score');
      if (cD2C >= 0 && !data[i][cD2C]) { data[i][cD2C] = macro.d2c || 5; rowUpdated = true; }
      if (cONDC >= 0 && !data[i][cONDC]) { data[i][cONDC] = macro.ondc || 5; rowUpdated = true; }

      // 1c. Rent Placeholder
      var cRent = headers.indexOf('RealEstate_Cost_SqFt');
      if (cRent >= 0 && !data[i][cRent] && data[i][col.Income]) {
        var baseRent = Math.round((parseFloat(data[i][col.Income]) * 0.45));
        data[i][cRent] = Math.max(60, baseRent);
        rowUpdated = true;
      }
    }

    // 2. GEOCODING
    if (col.Lat >= 0 && col.Lng >= 0 && (!data[i][col.Lat] || !data[i][col.Lng])) {
      try {
        var geoUrl = 'https://maps.googleapis.com/maps/api/geocode/json?address=' + encodeURIComponent(city + ', ' + state + ', India') + '&key=' + apiKey;
        var geoResp = JSON.parse(UrlFetchApp.fetch(geoUrl, {muteHttpExceptions: true}).getContentText());
        if (geoResp.status === 'OK') {
          data[i][col.Lat] = geoResp.results[0].geometry.location.lat;
          data[i][col.Lng] = geoResp.results[0].geometry.location.lng;
          rowUpdated = true;
        }
      } catch(e) {}
    }

    // 3. INFRASTRUCTURE & FOOTFALL TRIANGULATION
    if (col.RetailScore >= 0 && !data[i][col.RetailScore]) {
      var mallCount = fetchPlacesCount('shopping malls in ' + city + ', India', apiKey);
      data[i][col.RetailScore] = Math.min(10, Math.max(1, Math.round(mallCount / 1.5)));
      rowUpdated = true;
    }

    if (col.FootfallProxy >= 0 && !data[i][col.FootfallProxy]) {
      var cafeCount = fetchPlacesCount('popular cafes and restaurants in ' + city + ', India', apiKey);
      data[i][col.FootfallProxy] = Math.min(10, Math.max(1, Math.round(cafeCount / 2)));
      rowUpdated = true;
    }

    // 4. COMPETITIVE SATURATION
    if (col.CompCount >= 0 && !data[i][col.CompCount]) {
      var compCount = fetchPlacesCount(activeCategory + ' stores in ' + city + ', India', apiKey);
      data[i][col.CompCount] = compCount;

      if (col.Saturation >= 0 && col.UrbanPop >= 0 && data[i][col.UrbanPop] && parseFloat(data[i][col.UrbanPop]) > 0) {
        data[i][col.Saturation] = (compCount / parseFloat(data[i][col.UrbanPop])).toFixed(2);
      }
      rowUpdated = true;
    }

    if (rowUpdated) {
      updated++;
      Utilities.sleep(500);
    }
  }

  if (updated > 0) {
    sheet.getDataRange().setValues(data);
    ui.alert('⚡ Triangulation Complete!\n\nEnriched ' + updated + ' cities in ' + cityInfo.sheetName +
      '\nMacro data, Urban Catchment, Footfall proxies, Category Saturation.');
  } else {
    ui.alert('✅ All cities are already fully populated.');
  }
}


// ═══════════════════════════════════════════════════════════════
// MODULE 30-34: STRATEGY FRAMEWORKS (ALL DYNAMIC ROW MAPPED)
// CG-008: All frameworks use setByLabel/getByLabel
// ═══════════════════════════════════════════════════════════════

function menuCalcTAM() {
  var ui = SpreadsheetApp.getUi();
  var cityR = ui.prompt('TAM/SAM/SOM','Enter city name:',ui.ButtonSet.OK_CANCEL);
  if (cityR.getSelectedButton()!==ui.Button.OK) return;
  var catR = ui.prompt('TAM/SAM/SOM','Enter category:\n(Beauty & Personal Care / Fashion & Apparel / Food & Beverages / Health & Wellness)',ui.ButtonSet.OK_CANCEL);
  if (catR.getSelectedButton()!==ui.Button.OK) return;
  var city=cityR.getResponseText().trim(), category=catR.getResponseText().trim();

  var tamSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('TAM_SAM_SOM');
  if (!tamSheet) { ui.alert('❌ TAM_SAM_SOM sheet not found.'); return; }

  var cityInfo = getCitySheet();
  var cityData = sheetToObjects(cityInfo.sheetName, 2);
  var cityRowObj = cityData.data.find(function(c) { return c['City']&&c['City'].toString().toLowerCase()===city.toLowerCase(); });
  if (!cityRowObj) { ui.alert('❌ "'+city+'" not found in ' + cityInfo.sheetName); return; }

  // CG-008: Dynamic row lookup — no hardcoded B18, B19 etc.
  setByLabel(tamSheet, 'Target City', city);
  setByLabel(tamSheet, 'City', city);
  setByLabel(tamSheet, 'Category', category);
  setByLabel(tamSheet, 'State', cityRowObj['State']);

  try {
    var mktData = sheetToObjects('MARKET_SIZE_DB', 2);
    var mktRow = mktData.data.find(function(m) { return m['State']===cityRowObj['State']&&m['Category']===category; });
    if (mktRow) {
      setByLabel(tamSheet, 'Urban_Households_Lakh', mktRow['Urban_Households_Lakh']||'');
      setByLabel(tamSheet, 'Monthly_MPCE_Category', mktRow['Monthly_MPCE_Category']||'');
    }
  } catch(e){}

  SpreadsheetApp.flush();
  ui.alert('✅ TAM_SAM_SOM filled for '+city+' ('+category+')\n\nOpen the TAM_SAM_SOM sheet to see the full calculation.\nAdjust assumptions in blue cells to match your client.');
}

function menuStorePnL() {
  var ui = SpreadsheetApp.getUi();
  var cityR = ui.prompt('Store P&L','Enter city name:',ui.ButtonSet.OK_CANCEL);
  if (cityR.getSelectedButton()!==ui.Button.OK) return;
  var city=cityR.getResponseText().trim();

  // BUG-012: Explicit cancel check
  var fmtR = ui.prompt('Store P&L','Enter store format to filter rents (Optional):\n(High Street / Mall / Standalone)\nLeave blank for city-wide average.',ui.ButtonSet.OK_CANCEL);
  if (fmtR.getSelectedButton()!==ui.Button.OK) return;
  var formatFilter = fmtR.getResponseText().trim().toLowerCase();

  var pnlSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('STORE_UNIT_ECONOMICS');
  if (!pnlSheet) { ui.alert('❌ STORE_UNIT_ECONOMICS sheet not found.'); return; }

  // CG-008: Dynamic row lookup
  setByLabel(pnlSheet, 'City', city);

  try {
    var reData = sheetToObjects('REALESTATE_DB', 2);
    var rents = reData.data.filter(function(r) {
      var cityMatch = r['City'] && r['City'].toString().toLowerCase() === city.toLowerCase();
      if (!cityMatch) return false;
      if (formatFilter && r['Format'] && r['Format'].toString().toLowerCase().indexOf(formatFilter) === -1) return false;
      return true;
    });

    if (rents.length>0) {
      var avg = rents.reduce(function(s,r){return s+(parseFloat(r['Rent_Per_SqFt_Month'])||0);},0)/rents.length;
      setByLabel(pnlSheet, 'Rent_Per_SqFt_Month', Math.round(avg));
      ui.alert('✅ Loaded '+city+': avg ₹'+Math.round(avg)+'/sqft/month ('+rents.length+' '+(formatFilter||'total')+' data points)\n\nOpen STORE_UNIT_ECONOMICS to see the full P&L.');
    } else { ui.alert('⚠️ No rent data for '+city+' '+(formatFilter ? '('+formatFilter+')' : '')+'.\nEnter rent/sqft manually in STORE_UNIT_ECONOMICS.'); }
  } catch(e) { ui.alert('⚠️ REALESTATE_DB not found. Enter rent manually.'); }
}

function menuScoreRisks() {
  var ui = SpreadsheetApp.getUi();
  var cityR = ui.prompt('Risk Assessment','Enter city name:',ui.ButtonSet.OK_CANCEL);
  if (cityR.getSelectedButton()!==ui.Button.OK) return;
  var city=cityR.getResponseText().trim();
  var riskSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('RISK_ASSESSMENT');
  if (!riskSheet) { ui.alert('❌ RISK_ASSESSMENT sheet not found.'); return; }

  // CG-008: Dynamic row lookup
  setByLabel(riskSheet, 'City', city);

  ui.alert('✅ Risk assessment started for '+city+'.\n\nOpen RISK_ASSESSMENT sheet → score each of the 10 questions (1-5).\nThen write your 3 risk narrative bullets at the bottom.\nThose bullets go into your City Report and Business Case.');
}

function menuGenBusinessCase() {
  var ui = SpreadsheetApp.getUi();
  var config = getConfig();
  var bcSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('BUSINESS_CASE');
  var riskSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('RISK_ASSESSMENT');

  if (!bcSheet) { ui.alert('❌ BUSINESS_CASE sheet not found.'); return; }

  // CG-008: Dynamic label lookup — no hardcoded B4, B6, B7 etc.
  var brand = getByLabel(bcSheet, 'Brand_Name');
  var city = getByLabel(bcSheet, 'City');

  if (!brand || !city) {
    ui.alert('⚠️ Fill BUSINESS_CASE first:\nEnsure "Brand_Name" and "City" labels exist in column A with values in column B.');
    return;
  }

  var investment = getByLabel(bcSheet, 'Investment_Required') || 'N/A';
  var revenue = getByLabel(bcSheet, 'Annual_Revenue_Est') || 'N/A';
  var payback = getByLabel(bcSheet, 'Payback_Months') || 'N/A';
  var tam = getByLabel(bcSheet, 'TAM') || 'N/A';
  var sam = getByLabel(bcSheet, 'SAM') || 'N/A';
  var som = getByLabel(bcSheet, 'SOM_Year1') || 'N/A';

  var risks = 'Standard operational risks apply.';
  if (riskSheet) {
    var riskVal = getByLabel(riskSheet, 'Risk_Bullet_1') || getByLabel(riskSheet, 'Risk 1');
    if (riskVal) risks = riskVal;
  }

  // v5.1: shared callGemini() — model configurable, single code path
  var aiNarrative = '[AI Narrative Generation Disabled - Add GEMINI_API_KEY to CONFIG]';
  if (config.GEMINI_API_KEY) {
    var prompt = 'You are a Head of Retail Expansion presenting a new market entry business case to the board. ' +
                 'Write a compelling, professional 3-paragraph executive summary for launching "' + brand + '" in "' + city + '".\n\n' +
                 'Context:\n' +
                 '- Capex/Investment: ' + investment + '\n' +
                 '- Projected Year 1 Revenue: ' + revenue + '\n' +
                 '- Payback Period: ' + payback + '\n' +
                 '- TAM: ' + tam + ' | SAM: ' + sam + ' | SOM (Year 1): ' + som + '\n' +
                 '- Key Risks to Mitigate: ' + risks + '\n\n' +
                 'Instructions: Do not use bullet points. Focus heavily on the ROI, the market capture opportunity relative to the TAM/SAM, and how the identified risks will be managed. Maintain a confident, analytical tone.';
    aiNarrative = callGemini(config, prompt, 600, 0.6) || '[AI failed to generate narrative. Please review data and try again.]';
  }

  var docName = 'Business_Case_' + brand + '_' + city + '_' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM');
  var doc = DocumentApp.create(docName);
  var body = doc.getBody();

  body.appendParagraph('BUSINESS CASE: ' + brand + ' → ' + city).setHeading(DocumentApp.ParagraphHeading.HEADING1);
  body.appendParagraph('Prepared by ' + (config.FIRM_NAME || 'Your Firm') + ' | ' + Utilities.formatDate(new Date(), TZ, 'dd MMM yyyy'));
  body.appendHorizontalRule();

  body.appendParagraph('EXECUTIVE SUMMARY').setHeading(DocumentApp.ParagraphHeading.HEADING2);
  body.appendParagraph(aiNarrative);

  body.appendParagraph('INVESTMENT SUMMARY').setHeading(DocumentApp.ParagraphHeading.HEADING2);
  var table1 = body.appendTable([
    ['Metric', 'Value'],
    ['Total Investment / Capex', investment],
    ['Projected Annual Revenue', revenue],
    ['Estimated Payback Period', payback]
  ]);
  table1.getRow(0).editAsText().setBold(true);

  body.appendParagraph('MARKET OPPORTUNITY').setHeading(DocumentApp.ParagraphHeading.HEADING2);
  var table2 = body.appendTable([
    ['Layer', 'Size'],
    ['Total Addressable Market (TAM)', tam],
    ['Serviceable Available Market (SAM)', sam],
    ['Serviceable Obtainable Market (SOM) - Year 1', som]
  ]);
  table2.getRow(0).editAsText().setBold(true);

  body.appendParagraph('ENTRY STRATEGY & RISK MITIGATION').setHeading(DocumentApp.ParagraphHeading.HEADING2);
  body.appendParagraph('Key Risks Identified: ' + risks);
  body.appendParagraph('Rollout Plan: Pilot (1 store, 3 months) → Validate (3 stores, 6 months) → Scale (10+ stores, 12 months)');

  doc.saveAndClose();
  ui.alert('✅ Business Case generated with AI Executive Summary!\n\nCheck your Google Drive for: ' + docName);
}

function menuExpansionModel() {
  var ui = SpreadsheetApp.getUi();
  var stR = ui.prompt('Expansion Model','Current store count:',ui.ButtonSet.OK_CANCEL);
  if (stR.getSelectedButton()!==ui.Button.OK) return;
  var stores = parseInt(stR.getResponseText())||0;
  var buR = ui.prompt('Expansion Model','Budget:\n1. <₹50L\n2. ₹50L-2Cr\n3. ₹2-5Cr\n4. ₹5Cr+\n\nEnter 1-4:',ui.ButtonSet.OK_CANCEL);
  if (buR.getSelectedButton()!==ui.Button.OK) return;
  var budget = parseInt(buR.getResponseText())||1;
  var model='', reasoning='';
  if (stores<3) { model='COCO'; reasoning='<3 stores — unit economics not proven. Must own and operate to learn before franchising.'; }
  else if (budget<=1) { model='FOFO'; reasoning='Limited budget + proven model. Let franchise partners invest AND operate. Build SOPs first.'; }
  else if (budget>=3) { model='COCO (Tier 1) + FOCO (Tier 2)'; reasoning='Large budget = own flagships + franchise for scale.'; }
  else { model='FOCO'; reasoning='Balanced: external capital, brand-controlled operations.'; }
  ui.alert('🤝 RECOMMENDATION: '+model+'\n\n'+reasoning+'\n\nSee PARTNERSHIP_MODELS sheet for full comparison.');
}


// ═══════════════════════════════════════════════════════════════
// CHANGELOG
// ═══════════════════════════════════════════════════════════════
// v4.1/v4.2 → v5.0 (14 fixes, unchanged from v5.0):
// BUG-001..BUG-014 — see project history. Highlights: getSheet() null
// pattern, export off-by-one (r=1), dynamic row lookup everywhere,
// idempotent population projection, COMP_RIVALS category lookup.
//
// v5.0 → v5.1 (this build):
// FIX-101: safeAlert() — SpreadsheetApp.getUi() crashed every function
//          run from a time trigger (worst: Sunday auto-rescore died at
//          the final alert). All trigger-reachable alerts now safe.
// FIX-102: callGemini() shared helper — Gemini model read from CONFIG
//          key GEMINI_MODEL (default gemini-2.0-flash, v1beta endpoint).
//          Model deprecations now fixed via CONFIG, not code edits.
// FIX-103: generateInvoice() no longer double-releases the script lock
//          on the error path (released flag).
// FIX-104: generateInvoice() invoice counter resets to 1 when the
//          calendar year rolls over; INVOICE_YEAR auto-updates.
// FIX-105: weeklyD2CRadar() Series A/B/C readiness now matches the
//          captured stage letter — previously c.includes('a') matched
//          the letter "a" anywhere in the title (always true).
// FIX-106: All Utilities.formatDate timezones use 'Asia/Kolkata'
//          (IANA) instead of ambiguous 'IST'; trigger TZ centralized
//          in the TZ constant.
// FIX-107: fetchPlacesCount() migrated from legacy Places textsearch
//          to Places API (New) searchText — consistent with the store
//          scraper and safe for new API keys.
// FIX-108: menuAutoEnrichCityMaster() category prompt honors Cancel
//          instead of silently proceeding with 'Retail'.

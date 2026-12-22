/**
 * 40.Buys.gs — what was bought on Gili Meno goes into the bar POS stock (owner 21-22/12).
 *
 * Why: the staff buy on the island (eggs, vegetables, cleaning products…) and bring the note back to the reception,
 * which records the expense. Until now that purchase never reached the stock of the bar POS, so its counts and its
 * shopping list were wrong. Now the reception says WHAT was bought with the expense:
 *   - on the reception phone, "📷 Photo of the note": the photo is kept in Drive (folder "Rabbit Tree — expense notes")
 *     and Claude (the key AI_KEY of 37.Messages.gs, model of the drafts) reads it and proposes the lines: the POS
 *     item, the quantity, the unit, the price; the desk checks them, corrects, and records the expense as before.
 *   - or the lines are typed by hand, with the POS's list of items to search in.
 * The lines are kept in the tab Buy_Lines (one row per line, the expense id in column A). The bar POS reads them
 * every 5 minutes with pos_guests (`buys`) and turns each expense into a delivery "Gili Meno" in its stock; an
 * expense deleted here comes back as `gone` and the POS takes its delivery out.
 * The POS sends its list of items (by_items, the POS account) to the tab POS_Items; the desk reads it (by_list).
 *
 * Actions: by_items (POS account), by_list, by_scan (desk session). The lines are written by the `expense` op of
 * 30.UI_api.gs (save), read by pos_guests (recent).
 * Owner 22/12: keep the reading of a note open to other uses later (a supplier's bill at a delivery, a staff member
 * scanning a bill): readNote(b64, object) and the cleaning of its answer do not depend on the expense screen.
 *
 * Bills to check (owner 22/12, later the same day): the phone only takes the photo ("📷 New bill", by_bill_new: kept in
 * Drive, read at once by Claude, a row in the tab Bill_Queue); the reception computer checks it (by_bills, by_bill,
 * by_bill_reread) in a table: what is written (as read), the name, qty, unit, price, ONE CATEGORY PER LINE, and for
 * Restaurant / Bar / Cleaning the POS item; then one expense per category is written by the desk (the usual offline
 * `expense` op) and by_bill_done closes the bill and learns: what was written → category + item, in the tab Buy_Words
 * (seeded with the words of the 2026 expenses; Claude reads it first, the desk's corrections win). A bill still open
 * holds the reception's shift close (38.Orders.gs billsDue). "Nothing to record" needs a reason.
 * by_bill_hook (owner 22/12): the same photo sent from the staff app ("📷 Foto nota", opened by its notification when a
 * shopping on Gili Meno ends), with the staff app's key (DIRECTORY_KEY / HK_FEED_KEY) and the person's reception login.
 */
var BUYS = (function () {
  var ITEMS = 'POS_Items', LINES = 'Buy_Lines', FOLDER_NAME = 'Rabbit Tree — expense notes';
  var ITEM_HEAD = ['Id', 'Name', 'English', 'Unit', 'Kind', 'Packs', 'Sent at'];
  var LINE_HEAD = ['Expense id', 'Written at', 'By', 'Expense for', 'Item id', 'Name', 'Qty', 'Unit', 'Price', 'Rarely bought', 'Note photo', 'Shop'];
  var B = { ts: 0, at: 1, by: 2, obj: 3, id: 4, name: 5, qty: 6, unit: 7, price: 8, rare: 9, photo: 10, shop: 11 };
  var UNITS = ['kg', 'g', 'L', 'ml', 'pcs', 'pack'];
  var MAX_PHOTO_B64 = 2800000;                 // ~2 MB of JPEG (the phone makes it ~300 KB)
  var MAX_LINES = 30, KEEP_DAYS = 21;
  var AI = { url: 'https://api.anthropic.com/v1/messages', version: '2026-10-21', model: 'claude-haiku-5-5', perDay: 40 };
  // Expense buttons whose purchases go into the POS stock, and the kind of POS items they search first.
  var STOCK = { 'Restaurant': 'restaurant', 'Bar': 'bar', 'Cleaning': 'cleaning' };

  function err_(code, message) { var e = new Error(message || code); e.apiCode = code; return e; }
  function props_() { return PropertiesService.getScriptProperties(); }
  function tz_() { return SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(); }
  function text_(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max || 80); }
  function cell_(v, max) { var s = text_(v, max); return /^[=+\-@]/.test(s) ? "'" + s : s; }   // never a formula in the sheet
  function sheet_(name, head) {
    var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); sh.getRange(1, 1, 1, head.length).setValues([head]); sh.setFrozenRows(1); }
    return sh;
  }
  function rows_(sh, width) { var n = sh.getLastRow(); return n < 2 ? [] : sh.getRange(2, 1, n - 1, width).getValues(); }
  function num_(v) { var n = Number(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : NaN; }
  function folder_() {
    var p = props_(), id = p.getProperty('BY_FOLDER');
    if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* deleted: make a new one */ } }
    var f = DriveApp.createFolder(FOLDER_NAME);
    p.setProperty('BY_FOLDER', f.getId());
    return f;
  }

  // ---------- the POS's items ----------
  /** The POS account sends its list of stock items (at start, when it changes, once a day). */
  function setItems_(body, ctx) {
    var me = ctx.posUser(body.token);
    var list = Array.isArray(body.items) ? body.items.slice(0, 600) : [];
    var rows = list.map(function (it) {
      if (!it || !it.id) return null;
      var packs = (Array.isArray(it.packs) ? it.packs : []).slice(0, 8).map(function (p) {
        return p && p.id ? { id: text_(p.id, 60), name: text_(p.name, 60) } : null;
      }).filter(Boolean);
      return [cell_(it.id, 60), cell_(it.name, 80), cell_(it.en, 80), UNITS.indexOf(String(it.unit)) >= 0 ? String(it.unit) : 'pcs',
        cell_(it.kind, 20), JSON.stringify(packs), new Date()];
    }).filter(Boolean);
    if (!rows.length) throw err_('bad_request', 'No item');
    return ctx.lock(function () {
      var sh = sheet_(ITEMS, ITEM_HEAD);
      var old = sh.getLastRow() - 1;
      if (old > rows.length) {
        var blank = [];
        for (var i = rows.length; i < old; i++) blank.push(ITEM_HEAD.map(function () { return ''; }));
        sh.getRange(2 + rows.length, 1, blank.length, ITEM_HEAD.length).setValues(blank);
      }
      sh.getRange(2, 1, rows.length, ITEM_HEAD.length).setValues(rows);
      return { n: rows.length, by: me.username };
    });
  }
  function items_() {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ITEMS);
    if (!sh) return [];
    return rows_(sh, ITEM_HEAD.length).filter(function (r) { return r[0]; }).map(function (r) {
      var packs = [];
      try { packs = JSON.parse(String(r[5] || '[]')); } catch (e) { packs = []; }
      return { id: String(r[0]).replace(/^'/, ''), name: String(r[1]).replace(/^'/, ''), en: String(r[2]).replace(/^'/, ''), unit: String(r[3] || 'pcs'), kind: String(r[4] || ''), packs: packs };
    });
  }

  // ---------- reading the note (Claude) ----------
  var SCHEMA = { type: 'object', additionalProperties: false, required: ['readable', 'shop', 'total', 'lines'], properties: {
    readable: { type: 'boolean' }, shop: { type: 'string' }, total: { type: 'integer' },
    lines: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['written', 'item_id', 'qty', 'unit', 'pack_id', 'price'],
      properties: { written: { type: 'string' }, item_id: { type: 'string' }, qty: { type: 'number' }, unit: { type: 'string', enum: UNITS },
        pack_id: { type: 'string' }, price: { type: 'integer' } } } } } };
  var SYSTEM = [
    'You read a photo of a receipt or a handwritten note from a shop on Gili Meno (Indonesia), for The Rabbit Tree hostel.',
    'The staff bought food, drinks or cleaning products. Return every bought line of the note.',
    '- written: the line as written on the note (short).',
    '- item_id: the id of the matching item in the list given, or "" when nothing matches well. Indonesian and English names,',
    '  brands and spelling mistakes can match ("telor" = telur = eggs). Never guess an item that is not really the same thing.',
    '- qty and unit: how much was bought, in kg, g, L, ml, pcs or pack. "1 tray" of eggs = 30 pcs. "1/2 kg" = 0.5 kg.',
    '  When the line is one of the item\'s packs (its packs are listed), unit "pack", qty = how many packs, and pack_id its id.',
    '  Else pack_id "". When the quantity is not written, give 1 and the most likely unit.',
    '- price: the amount paid for that line in rupiah, a whole number (15.000 or 15k = 15000); 0 when not written.',
    '- total: the total of the note in rupiah (0 when not written); shop: the shop\'s name if written, else "".',
    '- readable: false when the photo is not a receipt or cannot be read; then lines may be empty.'
  ].join('\n');
  function ask_(key, b64, list, object) {
    var kind = STOCK[object] || '';
    var catalog = list.map(function (i) {
      return i.id + ' | ' + i.name + (i.en && i.en !== i.name ? ' (' + i.en + ')' : '') + ' | ' + i.unit + (i.kind ? ' | ' + i.kind : '') +
        (i.packs.length ? ' | packs: ' + i.packs.map(function (p) { return p.id + ' = ' + p.name; }).join('; ') : '');
    }).join('\n');
    var payload = { model: props_().getProperty('BY_MODEL') || AI.model, max_tokens: 3000,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM + '\n\n<items>\nid | name | unit | kind | packs\n' + catalog + '\n</items>',
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } },
        { type: 'text', text: 'The expense is for: ' + (object || 'unknown') + (kind ? ' (look first at the items of kind ' + kind + ')' : '') + '. Read this note.' }] }] };
    var res = UrlFetchApp.fetch(AI.url, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { 'x-api-key': key, 'anthropic-version': AI.version }, payload: JSON.stringify(payload) });
    if (res.getResponseCode() !== 200) throw new Error('Claude answered ' + res.getResponseCode() + ': ' + String(res.getContentText()).slice(0, 200));
    var body = JSON.parse(res.getContentText());
    if (body.stop_reason !== 'end_turn') return null;
    try { return JSON.parse((body.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('')); }
    catch (e) { return null; }
  }
  /** Cleans what Claude proposed: only known items, units and packs, numbers in their range. */
  function proposal_(out, list) {
    var byId = {};
    list.forEach(function (i) { byId[i.id] = i; });
    var lines = (out && Array.isArray(out.lines) ? out.lines : []).slice(0, MAX_LINES).map(function (l) {
      if (!l) return null;
      var it = byId[String(l.item_id || '')] || null;
      var unit = UNITS.indexOf(String(l.unit)) >= 0 ? String(l.unit) : (it ? it.unit : 'pcs');
      var pack = it && unit === 'pack' ? (it.packs.filter(function (p) { return p.id === String(l.pack_id || ''); })[0] || null) : null;
      if (unit === 'pack' && !pack) unit = it ? it.unit : 'pcs';
      var qty = num_(l.qty), price = Math.round(num_(l.price));
      return { id: it ? it.id : '', name: it ? it.name : text_(l.written, 80), written: text_(l.written, 80),
        qty: qty > 0 && qty < 100000 ? Math.round(qty * 1000) / 1000 : 1, unit: unit, pack: pack ? pack.id : '',
        price: price > 0 && price < 1e9 ? price : 0 };
    }).filter(function (l) { return l && (l.id || l.name); });
    var total = Math.round(num_(out && out.total));
    return { readable: !!(out && out.readable), shop: text_(out && out.shop, 60), total: total > 0 && total < 1e10 ? total : 0, lines: lines };
  }
  /** The desk's photo of a note: kept in Drive, then read by Claude (when AI_KEY is set). */
  function scan_(body, ctx) {
    var me = ctx.user(body.token);
    var data = String(body.data || '').replace(/^data:image\/jpeg;base64,/, '');
    if (!data || data.length > MAX_PHOTO_B64 || !/^[A-Za-z0-9+/=]+$/.test(data)) throw err_('bad_photo', 'The photo could not be sent, please take it again');
    var object = text_(body.object, 40);
    var day = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH.mm');
    var file = folder_().createFile(Utilities.newBlob(Utilities.base64Decode(data), 'image/jpeg', day + ' ' + (object || 'expense') + ' (' + me.name + ').jpg'));
    var out = { photo: file.getId(), ai: false };
    var p = props_(), key = p.getProperty('AI_KEY');
    if (!key) { out.why = 'no_key'; return out; }
    var today = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd');
    var used = p.getProperty('BY_DAY') === today ? Number(p.getProperty('BY_USED') || 0) : 0;
    if (used >= AI.perDay) { out.why = 'limit'; return out; }
    p.setProperty('BY_DAY', today); p.setProperty('BY_USED', String(used + 1));
    var list = items_(), read;
    try { read = ask_(key, data, list, object); } catch (e) { console.error(e); out.why = 'failed'; return out; }
    if (!read) { out.why = 'unreadable'; return out; }
    var prop = proposal_(read, list);
    out.ai = true; out.readable = prop.readable; out.shop = prop.shop; out.total = prop.total; out.lines = prop.lines;
    return out;
  }

  // ---------- the lines of an expense ----------
  /** Called by the `expense` op of 30.UI_api.gs once the expense is written: its lines (once per expense id). */
  function save(ts, p, me, object, at) {
    var lines = Array.isArray(p.buyLines) ? p.buyLines.slice(0, MAX_LINES) : [];
    var photo = text_(p.photo, 80);
    if (!lines.length && !photo) return 0;
    var sh = sheet_(LINES, LINE_HEAD);
    var done = rows_(sh, 1).some(function (r) { return String(r[0]) === String(ts); });
    if (done) return 0;
    var known = {};
    items_().forEach(function (i) { known[i.id] = i; });
    var rows = lines.map(function (l) {
      if (!l) return null;
      var id = text_(l.id, 60), it = known[id] || null;
      var qty = num_(l.qty), price = Math.round(num_(l.price));
      var unit = UNITS.indexOf(String(l.unit)) >= 0 ? String(l.unit) : 'pcs';
      var pack = unit === 'pack' && it ? (it.packs.filter(function (x) { return x.id === String(l.pack || ''); })[0] || null) : null;
      if (unit === 'pack' && !pack) unit = it ? it.unit : 'pcs';
      var name = it ? it.name : text_(l.name, 80);
      if (!name || !(qty > 0 && qty < 100000)) return null;
      return [String(ts), at, me.author || me.username, cell_(object, 40), it ? cell_(id, 60) : '', cell_(name, 80), qty,
        unit === 'pack' ? 'pack:' + pack.id : unit, price > 0 && price < 1e9 ? price : '', l.rare ? 'yes' : '', photo, cell_(p.shop, 60)];
    }).filter(Boolean);
    if (!rows.length) rows = [[String(ts), at, me.author || me.username, cell_(object, 40), '', '(photo of the note only)', '', '', '', '', photo, cell_(p.shop, 60)]];
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, LINE_HEAD.length).setValues(rows);
    return rows.length;
  }
  /**
   * For the bar POS (pos_guests): the expenses of the last 21 days with lines, newest last. `exists(ts)` says if the
   * expense is still in Entries (deleted at the reception: gone = the POS takes its delivery out).
   */
  function recent(exists) {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(LINES);
    if (!sh) return [];
    var since = Date.now() - KEEP_DAYS * 86400000, by = {}, order = [];
    rows_(sh, LINE_HEAD.length).forEach(function (r) {
      var ts = String(r[B.ts]);
      var at = r[B.at] instanceof Date ? r[B.at] : new Date(r[B.at]);
      if (!ts || !(at.getTime() >= since)) return;
      if (!by[ts]) { by[ts] = { ts: ts, at: at.toISOString(), by: String(r[B.by]), object: String(r[B.obj]).replace(/^'/, ''), shop: String(r[B.shop] || '').replace(/^'/, ''), lines: [] }; order.push(ts); }
      var unit = String(r[B.unit] || '');
      if (!(Number(r[B.qty]) > 0)) return;      // the row of a photo with no line
      by[ts].lines.push({ id: String(r[B.id] || '').replace(/^'/, ''), name: String(r[B.name]).replace(/^'/, ''), qty: Number(r[B.qty]),
        unit: unit.indexOf('pack:') === 0 ? 'pack' : unit, pack: unit.indexOf('pack:') === 0 ? unit.slice(5) : '',
        price: Number(r[B.price]) || 0, rare: String(r[B.rare]) === 'yes' });
    });
    return order.map(function (ts) { var x = by[ts]; x.gone = !exists(ts); return x; });
  }


  // ---------- bills to check (owner 22/12) ----------
  var BILLS = 'Bill_Queue', WORDS = 'Buy_Words';
  var BILL_HEAD = ['Id', 'Written at', 'By', 'Photo', 'Status', 'Read', 'Shop', 'Total', 'Done by', 'Done at', 'Note', 'Expenses'];
  var Q = { id: 0, at: 1, by: 2, photo: 3, status: 4, read: 5, shop: 6, total: 7, doneBy: 8, doneAt: 9, note: 10, exp: 11 };
  var WORD_HEAD = ['Written', 'Category', 'Item id', 'Times', 'Last'];
  var BILL_MODEL = 'claude-sonnet-5-5';   // handwriting in Indonesian: Sonnet reads it better than Haiku (BY_BILL_MODEL to change)
  var SEED = [["telur", "Restaurant", "telur"], ["egg", "Restaurant", "telur"], ["tomat", "Restaurant", "tomat"], ["selada", "Restaurant", "selada"], ["lettuce", "Restaurant", "selada"], ["timun", "Restaurant", "timun"], ["kol", "Restaurant", "kol"], ["cabbage", "Restaurant", "kol"], ["beras", "Restaurant", "beras"], ["tempe", "Restaurant", "tempe"], ["santan", "Restaurant", "santan-kara"], ["kangkung", "Restaurant", "kangkung"], ["nanas", "Restaurant", "nanas"], ["pisang", "Restaurant", "pisang"], ["sayur", "Restaurant", "sayur-ijo"], ["toge", "Restaurant", "taoge"], ["taoge", "Restaurant", "taoge"], ["cabai", "Restaurant", ""], ["cabe", "Restaurant", ""], ["bawang", "Restaurant", ""], ["tepung", "Restaurant", ""], ["margarin", "Restaurant", ""], ["gas", "Restaurant", ""], ["elpiji", "Restaurant", ""], ["lime", "Bar", "jeruk-nipis"], ["jeruk nipis", "Bar", "jeruk-nipis"], ["lemon", "Bar", ""], ["buah naga", "Bar", "buah-naga"], ["es batu", "Bar", "es-batu"], ["ice", "Bar", "es-batu"], ["pepaya", "Bar", "pepaya"], ["minuman", "Bar", ""], ["sampah", "Cleaning", ""], ["sikat", "Cleaning", ""], ["sabun", "Cleaning", ""], ["galon", "Water Refill", ""], ["water refill", "Water Refill", ""], ["isi ulang", "Water Refill", ""], ["cleo", "Water Refill", ""], ["narmada", "Water Refill", ""], ["lem", "Maintenance", ""], ["paku", "Maintenance", ""], ["kuas", "Maintenance", ""], ["seltip", "Maintenance", ""], ["selotip", "Maintenance", ""], ["isolasi", "Maintenance", ""], ["selang", "Maintenance", ""], ["keran", "Maintenance", ""], ["pipa", "Maintenance", ""], ["stopkontak", "Maintenance", ""], ["kalsiboard", "Maintenance", ""], ["cat", "Maintenance", ""], ["listrik", "Utilities", ""], ["pln", "Utilities", ""], ["token", "Utilities", ""], ["internet", "Utilities", ""], ["cidomo", "Bar", ""], ["dokar", "Bar", ""], ["buruh", "Bar", ""], ["ongkos", "Bar", ""], ["balon", "Guest's Amenities", ""], ["obat", "Guest's Amenities", ""]];
  var wordKey_ = function (s) { return String(s || '').toLowerCase().replace(/[^a-z0-9à-ü ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60); };
  function words_() {
    var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(WORDS);
    if (!sh) {
      sh = sheet_(WORDS, WORD_HEAD);
      var now = new Date();
      sh.getRange(2, 1, SEED.length, WORD_HEAD.length).setValues(SEED.map(function (w) { return [w[0], w[1], w[2], 0, now]; }));
    }
    return rows_(sh, WORD_HEAD.length).filter(function (r) { return r[0]; }).map(function (r) {
      return { word: String(r[0]).replace(/^'/, ''), category: String(r[1]).replace(/^'/, ''), item: String(r[2] || '').replace(/^'/, ''), times: Number(r[3]) || 0 };
    });
  }
  /** What the desk chose for each line, learnt for the next bills (a correction replaces the old choice). */
  function learn_(lines) {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(WORDS) || (words_(), SpreadsheetApp.getActiveSpreadsheet().getSheetByName(WORDS));
    var data = rows_(sh, WORD_HEAD.length), at = {}, now = new Date();
    data.forEach(function (r, i) { at[wordKey_(r[0])] = i; });
    var add = [];
    lines.forEach(function (l) {
      var k = wordKey_(l.written);
      if (!k || k.length < 2 || !l.category) return;
      var row = [cell_(k, 60), cell_(l.category, 40), cell_(l.item || '', 60)];
      if (at[k] != null) {
        var i = at[k];
        sh.getRange(i + 2, 1, 1, WORD_HEAD.length).setValues([row.concat([(Number(data[i][3]) || 0) + 1, now])]);
      } else { at[k] = -1; add.push(row.concat([1, now])); }
    });
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, WORD_HEAD.length).setValues(add);
  }

  var BILL_SCHEMA = { type: 'object', additionalProperties: false, required: ['readable', 'shop', 'total', 'lines'], properties: {
    readable: { type: 'boolean' }, shop: { type: 'string' }, total: { type: 'integer' },
    lines: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['written', 'name', 'qty', 'unit', 'pack_id', 'price', 'category', 'item_id', 'sure', 'legible'],
      properties: { written: { type: 'string' }, name: { type: 'string' }, qty: { type: 'number' }, unit: { type: 'string', enum: UNITS },
        pack_id: { type: 'string' }, price: { type: 'integer' }, category: { type: 'string' }, item_id: { type: 'string' },
        sure: { type: 'boolean' }, legible: { type: 'boolean' } } } } } };
  var BILL_SYSTEM = [
    'You read a photo of a receipt or a handwritten note (often in Indonesian) for The Rabbit Tree hostel on Gili Meno.',
    'Return EVERY line of the note that was paid for, in the order of the note.',
    '- written: the line exactly as written (short, keep the spelling).',
    '- name: a clean short name in English for what it is ("Eggs", "Tomatoes", "Gas refill", "Cidomo transport").',
    '- qty, unit (kg, g, L, ml, pcs, pack), pack_id: as bought. "1 tray" of eggs = 30 pcs. "1/2 kg" = 0.5 kg. A pack of the item\'s list:',
    '  unit "pack", qty = how many, pack_id its id; else pack_id "". Not written: qty 1 and the likely unit.',
    '- price: the amount paid for the line in rupiah, a whole number (15.000 or 15k = 15000); 0 when not written.',
    '- category: ONE of the categories given, for this line only (lines of one note can have different categories).',
    '  Use the hostel\'s words table first: it says how the hostel files a word (its choice wins over yours).',
    '  Gas is always Restaurant. Cidomo, dokar, porters (buruh) are transport of a delivery: never a stock item.',
    '  "" when you cannot tell.',
    '- item_id: for Restaurant, Bar and Cleaning lines, the id of the stock item in the list when it is really the same thing',
    '  (spelling mistakes, Indonesian / English names, brands can match); "-" when the line is not a stock item at all (gas,',
    '  transport, a bag, a service); "" when it is a stock thing but nothing in the list matches. Other categories: "".',
    '- sure: false when you hesitate on the reading, the category or the item.',
    '- legible: false when the line cannot be read; then written = what you see, the rest as best you can.',
    '- total: the total written on the note (0 when none); shop: the shop\'s name if written, else "".',
    '- readable: false when the photo is not a note or cannot be read at all.'
  ].join('\n');
  function askBill_(key, b64, cats) {
    var list = items_(), words = words_();
    var catalog = list.map(function (i) {
      return i.id + ' | ' + i.name + (i.en && i.en !== i.name ? ' (' + i.en + ')' : '') + ' | ' + i.unit + (i.kind ? ' | ' + i.kind : '') +
        (i.packs.length ? ' | packs: ' + i.packs.map(function (p) { return p.id + ' = ' + p.name; }).join('; ') : '');
    }).join('\n');
    var table = words.sort(function (a, b) { return b.times - a.times; }).slice(0, 400)
      .map(function (w) { return w.word + ' → ' + w.category + (w.item ? ' / ' + w.item : ''); }).join('\n');
    var payload = { model: props_().getProperty('BY_BILL_MODEL') || BILL_MODEL, max_tokens: 4000,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: BILL_SCHEMA } },
      system: BILL_SYSTEM + '\n\n<categories>\n' + cats.join('\n') + '\n</categories>\n\n<words>\nwritten → category / item\n' + table +
        '\n</words>\n\n<items>\nid | name | unit | kind | packs\n' + catalog + '\n</items>',
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } },
        { type: 'text', text: 'Read this note, line by line.' }] }] };
    var res = UrlFetchApp.fetch(AI.url, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { 'x-api-key': key, 'anthropic-version': AI.version }, payload: JSON.stringify(payload) });
    if (res.getResponseCode() !== 200) throw new Error('Claude answered ' + res.getResponseCode() + ': ' + String(res.getContentText()).slice(0, 200));
    var body = JSON.parse(res.getContentText());
    if (body.stop_reason !== 'end_turn') return null;
    try { return JSON.parse((body.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('')); }
    catch (e) { return null; }
  }
  /** What Claude read, cleaned: known categories / items / packs only; the words table wins for a word it knows. */
  function billProposal_(out, cats) {
    var byId = {}, list = items_(), learnt = {};
    list.forEach(function (i) { byId[i.id] = i; });
    words_().forEach(function (w) { learnt[wordKey_(w.word)] = w; });
    var lines = (out && Array.isArray(out.lines) ? out.lines : []).slice(0, 40).map(function (l) {
      if (!l) return null;
      var written = text_(l.written, 80), w = known_(learnt, written);
      var cat = cats.indexOf(String(l.category)) >= 0 ? String(l.category) : '';
      var itemId = String(l.item_id || '');
      if (w && cats.indexOf(w.category) >= 0) { cat = w.category; itemId = w.item; }
      var it = STOCK[cat] && byId[itemId] ? byId[itemId] : null;
      // not a stock item (gas, transport…): said by Claude ("-") or by the words table (a stock category with no item)
      var notStock = !!STOCK[cat] && !it && (itemId === '-' || (w && w.category === cat && !w.item));
      var unit = UNITS.indexOf(String(l.unit)) >= 0 ? String(l.unit) : (it ? it.unit : 'pcs');
      var pack = it && unit === 'pack' ? (it.packs.filter(function (p) { return p.id === String(l.pack_id || ''); })[0] || null) : null;
      if (unit === 'pack' && !pack) unit = it ? it.unit : 'pcs';
      var qty = num_(l.qty), price = Math.round(num_(l.price));
      return { written: written, name: text_(l.name, 80) || written, qty: qty > 0 && qty < 100000 ? Math.round(qty * 1000) / 1000 : 1,
        unit: unit, pack: pack ? pack.id : '', price: price > 0 && price < 1e9 ? price : 0, category: cat, item: it ? it.id : (notStock ? '-' : ''),
        sure: !!l.sure || !!w, legible: l.legible !== false, learnt: !!w };
    }).filter(function (l) { return l && (l.written || l.name); });
    var total = Math.round(num_(out && out.total));
    return { readable: !!(out && out.readable), shop: text_(out && out.shop, 60), total: total > 0 && total < 1e10 ? total : 0, lines: lines };
  }
  /** The words table's entry for what is written: the same text, else the longest word / phrase of the table found in it. */
  function known_(learnt, written) {
    var k = wordKey_(written);
    if (!k) return null;
    if (learnt[k]) return learnt[k];
    var best = null, hay = ' ' + k + ' ';
    Object.keys(learnt).forEach(function (w) {
      if (w.length >= 3 && hay.indexOf(' ' + w + ' ') >= 0 && (!best || w.length > best.length)) best = w;
    });
    return best ? learnt[best] : null;
  }
  function cats_(body) {
    var c = (Array.isArray(body.cats) ? body.cats : []).map(function (x) { return text_(x, 40); }).filter(Boolean).slice(0, 30);
    return c.length ? c : ['Restaurant', 'Bar', 'Water Refill', 'Maintenance', 'Cleaning', "Guest's services", 'Rabbit bike', 'Utilities', 'Laundry', 'other'];
  }
  /** Reads a bill with Claude (counted in the day's limit); null + why when it cannot. */
  function readBill_(b64, cats) {
    var p = props_(), key = p.getProperty('AI_KEY');
    if (!key) return { why: 'no_key' };
    var today = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd');
    var used = p.getProperty('BY_DAY') === today ? Number(p.getProperty('BY_USED') || 0) : 0;
    if (used >= AI.perDay) return { why: 'limit' };
    p.setProperty('BY_DAY', today); p.setProperty('BY_USED', String(used + 1));
    var read;
    try { read = askBill_(key, b64, cats); } catch (e) { console.error(e); return { why: 'failed' }; }
    if (!read) return { why: 'unreadable' };
    return { read: billProposal_(read, cats) };
  }
  function billRow_(sh, id) {
    var rows = rows_(sh, BILL_HEAD.length);
    for (var i = 0; i < rows.length; i++) if (String(rows[i][Q.id]) === String(id)) return { i: i + 2, r: rows[i] };
    return null;
  }
  function billView_(r) {
    var read = null;
    try { read = JSON.parse(String(r[Q.read] || 'null')); } catch (e) { read = null; }
    var at = r[Q.at] instanceof Date ? r[Q.at] : new Date(r[Q.at]);
    return { id: String(r[Q.id]), at: isNaN(at) ? '' : at.toISOString(), by: String(r[Q.by]), photo: String(r[Q.photo]), status: String(r[Q.status]),
      read: read, shop: String(r[Q.shop] || '').replace(/^'/, ''), total: Number(r[Q.total]) || 0 };
  }
  /** The phone: the photo is kept, read at once, and waits on the reception computer. */
  function billNew_(body, ctx, who) {
    var me = who || ctx.user(body.token);
    var data = String(body.data || '').replace(/^data:image\/jpeg;base64,/, '');
    if (!data || data.length > MAX_PHOTO_B64 || !/^[A-Za-z0-9+/=]+$/.test(data)) throw err_('bad_photo', 'The photo could not be sent, please take it again');
    var day = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH.mm');
    var file = folder_().createFile(Utilities.newBlob(Utilities.base64Decode(data), 'image/jpeg', day + ' bill (' + me.name + ').jpg'));
    var id = 'B' + Utilities.formatDate(new Date(), tz_(), 'yyyyMMddHHmmss') + Math.floor(Math.random() * 90 + 10);
    var got = readBill_(data, cats_(body));
    var read = got.read || { readable: false, shop: '', total: 0, lines: [], why: got.why };
    ctx.lock(function () {
      var sh = sheet_(BILLS, BILL_HEAD);
      sh.getRange(sh.getLastRow() + 1, 1, 1, BILL_HEAD.length).setValues([[id, new Date(), me.author || me.username, file.getId(), 'open',
        JSON.stringify(read).slice(0, 45000), cell_(read.shop, 60), read.total || '', '', '', '', '']]);
    });
    return { id: id, read: !!got.read, why: got.why || '', lines: read.lines.length };
  }
  function openBills_() {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(BILLS);
    if (!sh) return [];
    return rows_(sh, BILL_HEAD.length).filter(function (r) { return r[Q.id] && String(r[Q.status]) === 'open'; }).map(billView_);
  }
  function billGet_(body, ctx) {
    ctx.user(body.token);
    var sh = sheet_(BILLS, BILL_HEAD), f = billRow_(sh, body.id);
    if (!f) throw err_('not_found', 'This bill is not there any more');
    var v = billView_(f.r);
    try { v.data = Utilities.base64Encode(DriveApp.getFileById(v.photo).getBlob().getBytes()); } catch (e) { v.data = ''; }
    return { bill: v };
  }
  function billReread_(body, ctx) {
    ctx.user(body.token);
    var sh = sheet_(BILLS, BILL_HEAD), f = billRow_(sh, body.id);
    if (!f || String(f.r[Q.status]) !== 'open') throw err_('not_found', 'This bill is not there any more');
    var b64;
    try { b64 = Utilities.base64Encode(DriveApp.getFileById(String(f.r[Q.photo])).getBlob().getBytes()); } catch (e) { throw err_('no_photo', 'The photo is not in Drive any more'); }
    var got = readBill_(b64, cats_(body));
    if (!got.read) return { read: false, why: got.why };
    ctx.lock(function () { sh.getRange(f.i, Q.read + 1, 1, 3).setValues([[JSON.stringify(got.read).slice(0, 45000), cell_(got.read.shop, 60), got.read.total || '']]); });
    return { read: true };
  }
  /** Closed by the desk: the expenses written (their ids) and what was chosen per line (learnt), or "nothing" + why. */
  function billDone_(body, ctx) {
    var me = ctx.user(body.token);
    // owner 22/12: 'retake' = a bad photo thrown away (nothing learnt, no note); the shopping waits for a new photo
    var retake = body.outcome === 'retake';
    var nothing = body.outcome === 'nothing', note = text_(body.note, 200);
    if (nothing && note.length < 3) throw err_('note_needed', 'Write why there is nothing to record');
    var lines = (Array.isArray(body.lines) ? body.lines : []).slice(0, 40).map(function (l) {
      return l ? { written: text_(l.written, 80), category: text_(l.category, 40), item: text_(l.item, 60) } : null;
    }).filter(Boolean);
    var exps = (Array.isArray(body.expenses) ? body.expenses : []).map(function (x) { return text_(x, 30); }).filter(Boolean).slice(0, 20);
    return ctx.lock(function () {
      var sh = sheet_(BILLS, BILL_HEAD), f = billRow_(sh, body.id);
      if (!f) throw err_('not_found', 'This bill is not there any more');
      if (String(f.r[Q.status]) !== 'open') return { ok: true, already: true };
      sh.getRange(f.i, Q.status + 1).setValue(retake ? 'retake' : nothing ? 'nothing' : 'done');
      sh.getRange(f.i, Q.doneBy + 1, 1, 4).setValues([[me.author || me.username, new Date(), cell_(note, 200), exps.join(' ')]]);
      if (!nothing && !retake) learn_(lines);
      return { ok: true };
    });
  }
  /** For 38.Orders.gs: the open bills (they hold the shift close) and when bills were sent (a shopping is then noted). */
  function bills() {
    return openBills_().map(function (b) { return { id: b.id, at: b.at, by: b.by, shop: b.shop, total: b.total, lines: b.read && b.read.lines ? b.read.lines.length : 0 }; });
  }
  function billTimes() {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(BILLS);
    if (!sh) return [];
    var since = Date.now() - 2 * 86400000;
    // a photo thrown away ('retake') does not note the shopping: its reminder comes back
    return rows_(sh, 5).filter(function (r) { return String(r[4]) !== 'retake'; }).map(function (r) { var t = r[1] instanceof Date ? r[1].getTime() : Date.parse(r[1]); return t; }).filter(function (t) { return t >= since; });
  }

  function handle(body, ctx) {
    var a = String(body.action);
    if (a === 'by_bill_new') return billNew_(body, ctx);
    // owner 22/12: the same from a staff phone, through the staff app's server (its key; "📷 Foto nota" in the staff app)
    if (a === 'by_bill_hook') { if (!ctx.staffApp) throw err_('unknown_action', 'Unknown action'); return billNew_(body, ctx, ctx.staffApp(body)); }
    if (a === 'by_bills') { ctx.user(body.token); return { bills: openBills_() .map(function (b) { return { id: b.id, at: b.at, by: b.by, shop: b.shop, total: b.total, read: b.read }; }), items: items_(), stock: STOCK }; }
    if (a === 'by_bill') return billGet_(body, ctx);
    if (a === 'by_bill_reread') return billReread_(body, ctx);
    if (a === 'by_bill_done') return billDone_(body, ctx);
    if (a === 'by_items') return setItems_(body, ctx);
    if (a === 'by_list') { ctx.user(body.token); return { items: items_(), stock: STOCK, ai: !!props_().getProperty('AI_KEY') }; }
    if (a === 'by_scan') return scan_(body, ctx);
    throw err_('unknown_action', 'Unknown action');
  }

  // readNote: for another entry later (owner 22/12) — a photo + what it is for -> the proposed lines, nothing written.
  function readNote(b64, object) {
    var key = props_().getProperty('AI_KEY');
    if (!key) return null;
    var list = items_(), read = ask_(key, b64, list, object);
    return read ? proposal_(read, list) : null;
  }

  return { handle: handle, save: save, recent: recent, readNote: readNote, STOCK: STOCK, bills: bills, billTimes: billTimes, _words: words_ };
})();

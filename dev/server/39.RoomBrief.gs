/**
 * 39.RoomBrief.gs — a WhatsApp message about the guest's own room, ~20 minutes after the check-in (owner 19/12).
 *
 * Why: some rooms need a word the desk forgets half of the time (owner: "on ne peut pas compter sur eux"). The guest
 * gets it himself, on WhatsApp, once he has seen the room, in his language, with buttons to answer:
 *   - Single Room (the "Monk") and Twin Room: how the AC works with the ventilation between the two rooms → "Got it".
 *   - Tree House, Flying Boat (fan beds): many guests don't know we have AC beds → move to an AC bed for 30 000 IDR (women-only dorm 40 000, owner 28/12)
 *     per night (owner). Flying Boat: always that it is lively (in the heart of the hostel, its noise) and that a guest
 *     who prefers quiet nights can ask to change; when a Tree House bed is free on every night left: the Tree House,
 *     quieter and more tucked away (owner 19/12).
 *   - Bird Nest: the cheapest fan room, said poetically (an airy attic; up early; the toilets are a walk away, go before
 *     bed); when a double with AC and its own bathroom is free on every night left: the price per night more and in all.
 *   The other rooms get nothing: the check-in stays as fast as before.
 * The guest wrote to the reception's WhatsApp at check-in ("Connect on WhatsApp", 32.Checkin.gs), so for 24 hours a
 * free message with buttons may be sent (no template, nothing for Meta to approve): the texts are in the tab RB_Texts,
 * one row per piece, one column per language; the owner changes them there (an empty cell = the English one).
 * The tap comes back through the robot (bridge/whatsapp-worker.js, button id "RBK.…") → rb_wa_answer, written in
 * RB_Log; the robot thanks the guest with the text the script gives. The desk sees the answers in the Check-in tab
 * (rb_list) and ticks "Done" once the guest is moved (rb_done). Nothing is moved or charged by itself.
 *
 * Every 5 minutes (trigger RB_tick, installed by RB_setup). Test mode until the script property RB_LIVE = yes:
 * RB_tick then only says what it would send (RB_preview shows the texts). RB_DELAY_MIN (default 20) = minutes after
 * the check-in. Needs WA_YCLOUD_KEY and CI_WA_NUMBER (as 33.Housekeeping.gs) and Beds24 (31, for the free beds).
 */
var RB = (function () {
  var TEXTS = 'RB_Texts', LOG = 'RB_Log';
  var LOG_HEAD = ['Sent at', 'Booking', 'Guest', 'Room', 'Kind', 'WhatsApp', 'Language', 'Offers', 'Status', 'Answer', 'Answered at', 'Done by', 'Done at', 'Detail'];
  var L = { at: 0, book: 1, guest: 2, room: 3, kind: 4, wa: 5, lang: 6, offers: 7, status: 8, answer: 9, ansAt: 10, doneBy: 11, doneAt: 12, detail: 13 };
  var LANGS = ['en', 'fr', 'id', 'es', 'zh'];
  // Beds24 room types (ids as in js/rooms.js)
  var MONK = '353950', TWIN = '460594', TREE = '460595', BOAT = '353329', NEST = '460596';
  var AC_DORMS = ['460594', '460592', '460593'];              // Twin Room, Bola Bola, Pillow Room (female dorms left out)
  var DOUBLES_AC = ['353330', '460597'];                       // Double inside building, White House: AC + own bathroom
  var AC_PRICE = 30000;                                        // per night (owner 19/12)
  // owner 28/12: the women-only dorms (Familly Rabbit Cave, Gd Ma Female Dorm) are offered too, +40 000 a night (Beds24:
  // 170 000 against 130 000 for a fan bed). We do not know who is a woman: the sentence says "women-only".
  var FEMALE_DORMS = ['353054', '353328'], FEMALE_PRICE = 40000;
  var WINDOW_H = 23;                                           // WhatsApp lets us write freely 24 h after the guest's message

  // The texts, as written the first time in RB_Texts (the owner edits them there). {first} {room} {price} {diff} {total} {nights}
  var DEFAULTS = [
    ['monk', "Hi {first}! 🐰 A little secret about your room: its cool air comes from the AC of the Twin Room right next door, through the vent. Open the vent so the fresh air can come in 🌬️ If it ever feels too warm, don't be shy: knock next door and say hi, it's a nice way to meet your neighbours! The best temperature for both rooms is 24°C. If nobody is there, just ask the reception and we'll check the AC for you.",
      "Bonjour {first} ! 🐰 Un petit secret sur votre chambre : sa fraîcheur vient de la clim de la Twin Room juste à côté, par la ventilation. Ouvrez bien la ventilation pour laisser passer l'air frais 🌬️ S'il fait un peu trop chaud, n'hésitez pas : frappez à côté et dites bonjour, c'est une jolie façon de rencontrer vos voisins ! La bonne température pour les deux chambres, c'est 24 °C. S'il n'y a personne, demandez simplement à la réception, on vérifie la clim pour vous.",
      "Halo {first}! 🐰 Rahasia kecil kamar Anda: udara sejuknya berasal dari AC Twin Room di sebelah, lewat ventilasi. Buka ventilasinya supaya udara segar bisa masuk 🌬️ Kalau terasa terlalu panas, jangan sungkan: ketuk pintu sebelah dan sapa mereka, cara yang menyenangkan untuk berkenalan dengan tetangga! Suhu terbaik untuk kedua kamar adalah 24°C. Kalau tidak ada orang, cukup minta bantuan resepsionis, kami akan cek AC-nya.",
      "¡Hola {first}! 🐰 Un pequeño secreto de tu habitación: su aire fresco viene del aire acondicionado de la Twin Room de al lado, por la ventilación. Abre bien la ventilación para que entre el aire fresco 🌬️ Si hace demasiado calor, no te cortes: llama a la puerta de al lado y saluda, ¡es una forma bonita de conocer a tus vecinos! La mejor temperatura para las dos habitaciones es 24 °C. Si no hay nadie, pide ayuda en recepción y revisamos el aire por ti.", ''],
    ['twin', "Hi {first}! 🐰 A little secret about your room: your AC also cools the small room next door through the vent, so your neighbour shares your fresh air 🌬️ The best temperature for both rooms is 24°C. If someone knocks about the air, that's your neighbour saying hi: a nice way to meet! Any question, the reception is here for you.",
      "Bonjour {first} ! 🐰 Un petit secret sur votre chambre : votre clim rafraîchit aussi la petite chambre d'à côté par la ventilation, votre voisin partage donc votre air frais 🌬️ La bonne température pour les deux chambres, c'est 24 °C. Si quelqu'un frappe pour la fraîcheur, c'est votre voisin qui vient dire bonjour : une jolie façon de se rencontrer ! Une question ? La réception est là pour vous.",
      "Halo {first}! 🐰 Rahasia kecil kamar Anda: AC Anda juga mendinginkan kamar kecil di sebelah lewat ventilasi, jadi tetangga Anda ikut menikmati udara sejuk 🌬️ Suhu terbaik untuk kedua kamar adalah 24°C. Kalau ada yang mengetuk soal udara, itu tetangga Anda yang ingin menyapa: cara yang menyenangkan untuk berkenalan! Ada pertanyaan? Resepsionis siap membantu.",
      "¡Hola {first}! 🐰 Un pequeño secreto de tu habitación: tu aire acondicionado también refresca la habitación pequeña de al lado por la ventilación, así que tu vecino comparte tu aire fresco 🌬️ La mejor temperatura para las dos habitaciones es 24 °C. Si alguien llama por el aire, es tu vecino que viene a saludar: ¡una forma bonita de conoceros! ¿Alguna pregunta? Recepción está para ayudarte.", ''],
    ['fan_hello', "Hi {first}! 🐰 Welcome to the {room}. Your bed is cooled by a fan and the island breeze.",
      "Bonjour {first} ! 🐰 Bienvenue au {room}. Votre lit est rafraîchi par un ventilateur et la brise de l'île.",
      "Halo {first}! 🐰 Selamat datang di {room}. Tempat tidur Anda didinginkan kipas angin dan angin pulau.",
      "¡Hola {first}! 🐰 Bienvenido al {room}. Tu cama se refresca con un ventilador y la brisa de la isla.", ''],
    ['fan_ac', "Many guests don't know it: we also have air-conditioned beds. You can move to one for {price} IDR per night.",
      "Beaucoup de voyageurs ne le savent pas : nous avons aussi des lits climatisés. Vous pouvez en prendre un pour {price} IDR de plus par nuit.",
      "Banyak tamu belum tahu: kami juga punya tempat tidur ber-AC. Anda bisa pindah ke sana dengan tambahan {price} IDR per malam.",
      "Muchos no lo saben: también tenemos camas con aire acondicionado. Puedes cambiarte a una por {price} IDR más por noche.", ''],
    ['fan_ac_w', "For women: a bed in our women-only dorm (with AC too) is {wprice} IDR per night more.",
      "Pour les femmes : un lit dans notre dortoir réservé aux femmes (climatisé aussi) coûte {wprice} IDR de plus par nuit.",
      "Untuk tamu perempuan: tempat tidur di dorm khusus perempuan kami (juga ber-AC) tambahan {wprice} IDR per malam.",
      "Para mujeres: una cama en nuestro dormitorio solo para mujeres (también con aire) cuesta {wprice} IDR más por noche.", ''],
    ['fan_ac_wonly', "Many guests don't know it: we also have air-conditioned beds in our women-only dorm, for {wprice} IDR per night more.",
      "Beaucoup de voyageurs ne le savent pas : nous avons aussi des lits climatisés dans notre dortoir réservé aux femmes, pour {wprice} IDR de plus par nuit.",
      "Banyak tamu belum tahu: kami juga punya tempat tidur ber-AC di dorm khusus perempuan, dengan tambahan {wprice} IDR per malam.",
      "Muchos no lo saben: también tenemos camas con aire en nuestro dormitorio solo para mujeres, por {wprice} IDR más por noche.", ''],
    ['boat_life', "One thing to know: the Flying Boat is right in the heart of the hostel, so it's lively and you'll hear the life of the place, especially in the evening. If you'd rather have quieter nights, just tell us: we'll gladly find you another room.",
      "Une chose à savoir : le Flying Boat est en plein cœur de l'hostel, c'est donc un endroit animé où l'on entend la vie du lieu, surtout le soir. Si vous préférez des nuits plus calmes, dites-le-nous simplement : on vous trouvera volontiers une autre chambre.",
      "Satu hal yang perlu Anda tahu: Flying Boat ada di jantung hostel, jadi suasananya ramai dan Anda akan mendengar kehidupan hostel, terutama di malam hari. Kalau Anda lebih suka malam yang tenang, cukup beri tahu kami: dengan senang hati kami carikan kamar lain.",
      "Algo que debes saber: el Flying Boat está en pleno corazón del hostel, así que es un sitio animado donde se oye la vida del lugar, sobre todo por la noche. Si prefieres noches más tranquilas, dínoslo: con gusto te buscamos otra habitación.", ''],
    ['fan_tree', "Good news: a bed is free in our Tree House for your whole stay (also a fan room, same price). It's more tucked away and quieter, away from the buzz of the hostel, if you'd like to move there.",
      "Bonne nouvelle : un lit est libre dans notre Tree House pour tout votre séjour (ventilateur aussi, même prix). Elle est plus à l'écart et plus calme, loin de l'animation de l'hostel, si vous voulez y aller.",
      "Kabar baik: ada tempat tidur kosong di Tree House kami untuk seluruh masa menginap Anda (juga kipas angin, harga sama). Tempatnya lebih tersembunyi dan lebih tenang, jauh dari keramaian hostel, kalau Anda mau pindah.",
      "Buena noticia: hay una cama libre en nuestra Tree House para toda tu estancia (también con ventilador, mismo precio). Está más apartada y es más tranquila, lejos del ajetreo del hostel, si quieres cambiarte.", ''],
    ['nest', "Hi {first}! 🐰 Welcome to the Bird Nest, our little attic in the trees. Up here the breeze does all the work: open air, leaves all around, the sky right above you. Two secrets from the nest: the birds and the sun wake you up early (the best seat for sunrise ☀️), and the toilets are a little walk away, so a last visit before bed is a good idea 🌙",
      "Bonjour {first} ! 🐰 Bienvenue au Bird Nest, notre petit grenier dans les arbres. Ici, c'est la brise qui fait tout : grand air, feuillage tout autour, le ciel juste au-dessus. Deux secrets du nid : les oiseaux et le soleil vous réveillent tôt (la meilleure place pour le lever du soleil ☀️), et les toilettes sont un peu loin, alors un dernier passage avant de dormir est une bonne idée 🌙",
      "Halo {first}! 🐰 Selamat datang di Bird Nest, loteng kecil kami di antara pepohonan. Di atas sini angin yang bekerja: udara terbuka, dedaunan di sekitar, langit tepat di atas Anda. Dua rahasia sarang: burung dan matahari membangunkan Anda pagi-pagi (tempat terbaik untuk matahari terbit ☀️), dan toilet agak jauh, jadi sebaiknya ke toilet dulu sebelum tidur 🌙",
      "¡Hola {first}! 🐰 Bienvenido al Bird Nest, nuestro pequeño desván entre los árboles. Aquí arriba la brisa lo hace todo: aire libre, hojas alrededor y el cielo justo encima. Dos secretos del nido: los pájaros y el sol te despiertan temprano (el mejor sitio para el amanecer ☀️), y los baños quedan un poco lejos, así que mejor una última visita antes de dormir 🌙", ''],
    ['nest_up', "If you ever feel like a classic double room with air conditioning and your own bathroom, one is free for your whole stay: +{diff} IDR per night ({total} IDR for your {nights} nights).",
      "Si l'envie vous prend d'une chambre double plus classique, avec clim et salle de bain privée, il y en a une de libre pour tout votre séjour : +{diff} IDR par nuit ({total} IDR pour vos {nights} nuits).",
      "Kalau Anda ingin kamar double yang lebih klasik dengan AC dan kamar mandi sendiri, ada satu yang kosong untuk seluruh masa menginap Anda: +{diff} IDR per malam ({total} IDR untuk {nights} malam Anda).",
      "Si te apetece una habitación doble más clásica, con aire acondicionado y baño privado, hay una libre para toda tu estancia: +{diff} IDR por noche ({total} IDR por tus {nights} noches).", ''],
    // buttons: at most 20 characters (WhatsApp)
    ['btn_ok', 'Got it 👍', 'Compris 👍', 'Mengerti 👍', 'Entendido 👍', ''],
    ['btn_ac', 'AC bed please', 'Lit clim, svp', 'Mau tempat AC', 'Cama con aire', ''],
    ['btn_tree', 'Tree House bed', 'Lit Tree House', 'Ke Tree House', 'Cama Tree House', ''],
    ['btn_up', 'Show me the double', 'Voir la double', 'Lihat kamar double', 'Ver la doble', ''],
    ['btn_stay', "I'm happy here", 'Je reste ici', 'Saya tetap di sini', 'Me quedo aquí', ''],
    ['btn_nest', 'I love my nest 🪺', "J'adore mon nid 🪺", 'Suka sarang ini 🪺', 'Me encanta 🪺', ''],
    // what the robot answers after a tap
    ['thanks_ok', 'Thank you! Enjoy your stay 🐰', 'Merci ! Bon séjour 🐰', 'Terima kasih! Selamat menikmati 🐰', '¡Gracias! Disfruta tu estancia 🐰', ''],
    ['thanks_ac', "Great! Please pass by the reception: we will move you to an AC bed ({price} IDR per night). The team will help you with your bags and show you the way to your new bed 🐰",
      "Parfait ! Passez à la réception : on vous installe dans un lit climatisé ({price} IDR par nuit). L'équipe vous aidera pour vos sacs et vous montrera le chemin jusqu'à votre nouveau lit 🐰",
      "Siap! Silakan ke resepsionis: kami akan memindahkan Anda ke tempat tidur ber-AC ({price} IDR per malam). Tim kami akan membantu membawa tas Anda dan menunjukkan jalan ke tempat tidur baru 🐰",
      "¡Genial! Pasa por recepción: te cambiamos a una cama con aire ({price} IDR por noche). El equipo te ayudará con tus bolsas y te enseñará el camino a tu nueva cama 🐰", ''],
    ['thanks_tree', "Great! Please pass by the reception: we will move you to the Tree House. The team will help you with your bags and show you the way to your new bed 🐰",
      "Parfait ! Passez à la réception : on vous installe dans la Tree House. L'équipe vous aidera pour vos sacs et vous montrera le chemin jusqu'à votre nouveau lit 🐰",
      "Siap! Silakan ke resepsionis: kami akan memindahkan Anda ke Tree House. Tim kami akan membantu membawa tas Anda dan menunjukkan jalan ke tempat tidur baru 🐰",
      "¡Genial! Pasa por recepción: te cambiamos a la Tree House. El equipo te ayudará con tus bolsas y te enseñará el camino a tu nueva cama 🐰", ''],
    ['thanks_up', 'With pleasure! Please pass by the reception, we will show you the room. 🐰', 'Avec plaisir ! Passez à la réception, on vous montre la chambre. 🐰',
      'Dengan senang hati! Silakan ke resepsionis, kami tunjukkan kamarnya. 🐰', '¡Con gusto! Pasa por recepción y te enseñamos la habitación. 🐰', ''],
    ['thanks_stay', 'Perfect, enjoy your stay! 🐰', 'Parfait, bon séjour ! 🐰', 'Baik, selamat menikmati! 🐰', '¡Perfecto, disfruta tu estancia! 🐰', ''],
    ['thanks_old', 'Thank you! For this, please see the reception. 🐰', "Merci ! Pour ça, voyez avec la réception. 🐰", 'Terima kasih! Untuk ini, silakan ke resepsionis. 🐰', '¡Gracias! Para esto, pregunta en recepción. 🐰', ''],
  ];

  function err_(code, message) { var e = new Error(message || code); e.apiCode = code; return e; }
  function props_() { return PropertiesService.getScriptProperties(); }
  function tz_() { return SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(); }
  function ymd_(d) { return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd'); }
  function plus_(day, n) { var d = Utilities.parseDate(day, tz_(), 'yyyy-MM-dd'); d.setDate(d.getDate() + n); return ymd_(d); }
  function nightsBetween_(first, last) { return Math.round((Utilities.parseDate(last, tz_(), 'yyyy-MM-dd') - Utilities.parseDate(first, tz_(), 'yyyy-MM-dd')) / 86400000) + 1; }
  function money_(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function sheet_(name, head) {
    var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); sh.getRange(1, 1, 1, head.length).setValues([head]); sh.setFrozenRows(1); }
    return sh;
  }
  function rows_(sh, width) { var n = sh.getLastRow(); return n < 2 ? [] : sh.getRange(2, 1, n - 1, width).getValues(); }
  function sameKey_(a, b) {
    a = String(a || ''); b = String(b || '');
    var diff = a.length ^ b.length;
    for (var i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
    return diff === 0 && a.length > 0;
  }
  function signed_(text) {
    var secret = props_().getProperty('CI_WA_SECRET') || props_().getProperty('HK_FEED_KEY') || '';
    if (!secret) throw err_('not_set_up', 'CI_WA_SECRET is missing');
    return Utilities.computeHmacSha256Signature('RB|' + text, secret).slice(0, 8)
      .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
  }

  // ---------- texts ----------
  function texts_() {
    var sh = sheet_(TEXTS, ['Piece'].concat(LANGS)), out = {};
    rows_(sh, 1 + LANGS.length).forEach(function (r) { if (r[0]) out[String(r[0])] = r.slice(1).map(String); });
    DEFAULTS.forEach(function (d) { if (!out[d[0]]) out[d[0]] = d.slice(1); });
    return out;
  }
  function t_(T, key, lang, vars) {
    var row = T[key] || [], i = LANGS.indexOf(lang);
    var s = (i >= 0 && row[i]) || row[0] || '';
    return s.replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] != null ? String(vars[k]) : m; });
  }
  function unwritten_(s) { return /\[TO WRITE/i.test(s); }

  // ---------- who gets what ----------
  /**
   * The message for one booking: {kind, text, buttons:[{choice, title}], offers:[…]} or null (nothing to say).
   * b: {roomId, propId, firstNight, lastNight, numAdult}; first: first name; today: yyyy-MM-dd.
   */
  function compose_(b, first, lang, today, T, roomName) {
    var room = String(b.roomId), lastNight = String(b.lastNight || today);
    var from = today > String(b.firstNight) ? today : String(b.firstNight), left = nightsBetween_(from, lastNight);
    var vars = { first: first || 'there', room: roomName || '', price: money_(AC_PRICE), nights: left };
    function btn(choice) { return { choice: choice, title: t_(T, 'btn_' + choice, lang).slice(0, 20) }; }
    var free = null;
    function offer_() {
      if (free) return free;
      free = {};
      try { free = (B24.offer(b.propId || '', from, lastNight, 1, 0) || {}).rooms || {}; } catch (e) { free = {}; }
      return free;
    }
    function hasBed(ids) { var o = offer_(); return ids.filter(function (id) { return o[id] && o[id].avail > 0; }); }
    if (room === MONK || room === TWIN) {
      var s = t_(T, room === MONK ? 'monk' : 'twin', lang, vars);
      if (unwritten_(s)) return null; // the owner has not written it yet: nothing goes out
      return { kind: room === MONK ? 'monk' : 'twin', text: s, buttons: [btn('ok')], offers: [] };
    }
    if (room === TREE || room === BOAT) {
      var ac = hasBed(AC_DORMS), fem = hasBed(FEMALE_DORMS), tree = room === BOAT ? hasBed([TREE]) : [];
      // Tree House: nothing to offer = nothing to say. Flying Boat: always told it is lively (owner 19/12), the Tree House only when free.
      if (room === TREE && !ac.length && !fem.length) return null;
      vars.wprice = money_(FEMALE_PRICE);
      var acText = ac.length ? t_(T, 'fan_ac', lang, vars) + (fem.length ? ' ' + t_(T, 'fan_ac_w', lang, vars) : '') : fem.length ? t_(T, 'fan_ac_wonly', lang, vars) : '';
      var anyAc = ac.length || fem.length;
      var text = t_(T, 'fan_hello', lang, vars) + (acText ? ' ' + acText : '') +
        (room === BOAT ? '\n\n' + t_(T, 'boat_life', lang, vars) : '') + (tree.length ? '\n\n' + t_(T, 'fan_tree', lang, vars) : '');
      var buttons = (anyAc ? [btn('ac')] : []).concat(tree.length ? [btn('tree')] : []).concat([btn(anyAc || tree.length ? 'stay' : 'ok')]);
      return { kind: room === BOAT ? 'flying_boat' : 'tree_house', text: text, buttons: buttons,
        offers: (ac.length ? ['ac'] : []).concat(fem.length ? ['acw'] : []).concat(tree.length ? ['tree'] : []) };
    }
    if (room === NEST) {
      var text2 = t_(T, 'nest', lang, vars), offers = [];
      var dbl = hasBed(DOUBLES_AC).map(function (id) { return { id: id, price: offer_()[id].price }; }).filter(function (x) { return x.price > 0; })
        .sort(function (a, c) { return a.price - c.price; })[0];
      if (dbl) {
        var paid = 0;
        try { paid = Number(B24.charges(String(b.bookId))) || 0; } catch (e) { paid = 0; }
        var all = nightsBetween_(String(b.firstNight), lastNight);
        var perNow = all > 0 ? paid / all : 0, perDbl = dbl.price / left, diff = Math.max(0, Math.round((perDbl - perNow) / 1000) * 1000);
        vars.diff = money_(diff); vars.total = money_(dbl.price);
        text2 += '\n\n' + t_(T, 'nest_up', lang, vars);
        offers.push('up:' + dbl.id + ':' + diff);
      }
      return { kind: 'bird_nest', text: text2, buttons: (dbl ? [btn('up')] : []).concat([btn('nest')]), offers: offers };
    }
    return null;
  }

  // ---------- sending ----------
  function waFrom_() { return String(props_().getProperty('CI_WA_NUMBER') || '').replace(/[^0-9]/g, ''); }
  function sendButtons_(to, text, buttons, bookId) {
    var key = props_().getProperty('WA_YCLOUD_KEY');
    if (!key) throw err_('not_set_up', 'WA_YCLOUD_KEY is missing');
    var body = { from: '+' + waFrom_(), to: '+' + to, type: 'interactive', interactive: { type: 'button', body: { text: text.slice(0, 1024) },
      action: { buttons: buttons.slice(0, 3).map(function (x) {
        var id = 'RBK.' + bookId + '.' + x.choice;
        return { type: 'reply', reply: { id: id + '.' + signed_(id), title: x.title } };
      }) } } };
    var res = UrlFetchApp.fetch('https://api.ycloud.com/v2/whatsapp/messages/sendDirectly', { method: 'post', contentType: 'application/json',
      headers: { 'X-API-Key': key }, muteHttpExceptions: true, payload: JSON.stringify(body) });
    var code = res.getResponseCode(), json = {};
    try { json = JSON.parse(res.getContentText() || '{}') || {}; } catch (e) { json = {}; }
    var ok = code >= 200 && code < 300 && json.status !== 'failed';
    return { ok: ok, error: ok ? '' : String((json.error && (json.error.message || json.error.code)) || json.errorMessage || ('HTTP ' + code)) };
  }

  /** Every 5 minutes: the guests checked in 20 min to 23 h ago, in one of these rooms, with WhatsApp, not yet written to. */
  function tick() {
    var p = props_(), live = p.getProperty('RB_LIVE') === 'yes';
    if (!p.getProperty('WA_YCLOUD_KEY') || !waFrom_()) return 'Not set up: WA_YCLOUD_KEY and CI_WA_NUMBER are needed';
    if (typeof B24 === 'undefined' || !B24.booking) return 'Beds24 is not connected';
    var delay = (Number(p.getProperty('RB_DELAY_MIN')) || 20) * 60000, now = Date.now(), today = ymd_(new Date());
    var log = sheet_(LOG, LOG_HEAD), done = {};
    // a booking is written to once; in test mode once as "test" too (going live then sends it for real)
    rows_(log, LOG_HEAD.length).forEach(function (r) {
      var st = String(r[L.status]);
      if (st === 'desk') return; // the desk told the guest at check-in: the WhatsApp still goes (owner 19/12: both)
      if (live ? st !== 'test' : true) done[String(r[L.book]).replace(/^'/, '')] = true;
    });
    var gs = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('CI_Guests');
    if (!gs) return 'No CI_Guests tab';
    var T = texts_(), report = [], seen = {};
    rows_(gs, 20).forEach(function (r) {
      var bookId = String(r[2]).replace(/^'/, ''), at = r[14] instanceof Date ? r[14].getTime() : 0;
      if (String(r[12]) !== 'checked in' || !/^\d+$/.test(bookId) || String(r[18])) return;           // real bookings only
      if (!at || now - at < delay || now - at > WINDOW_H * 3600000) return;
      var wa = String(r[17] || '').replace(/[^0-9]/g, '');
      if (!wa || done[bookId] || seen[bookId]) return;
      seen[bookId] = true;
      var b = B24.booking(bookId);
      if (!b) return report.push(bookId + ': not found in Beds24');
      var lang = LANGS.indexOf(String(r[15])) >= 0 ? String(r[15]) : 'en', first = String(r[4] || r[3]).split(' ')[0];
      var m = compose_(b, first, lang, today, T, String(r[5]));
      if (!m) return; // a room with nothing to say
      var row = new Array(LOG_HEAD.length).fill('');
      row[L.at] = new Date(); row[L.book] = "'" + bookId; row[L.guest] = String(r[4] || r[3]); row[L.room] = String(r[5]); row[L.kind] = m.kind;
      row[L.wa] = "'+" + wa; row[L.lang] = lang; row[L.offers] = m.offers.join(' ');
      if (!live) { row[L.status] = 'test'; row[L.detail] = m.text.slice(0, 300); report.push(bookId + ': TEST MODE, would send ' + m.kind + ' to +' + wa + ' (' + lang + ')'); }
      else {
        var s = sendButtons_(wa, m.text, m.buttons, bookId);
        row[L.status] = s.ok ? 'sent' : 'failed'; row[L.detail] = s.ok ? '' : s.error.slice(0, 200);
        report.push(bookId + ': ' + (s.ok ? 'sent ' + m.kind : 'FAILED ' + s.error));
      }
      log.appendRow(row);
    });
    return report.join('\n') || 'Nothing to send';
  }

  /** The guest tapped a button (the robot passes its id). Returns the text the robot answers. */
  function waAnswer(body) {
    var secret = props_().getProperty('CI_WA_SECRET');
    if (!secret || !sameKey_(body.secret, secret)) { Utilities.sleep(500); throw err_('forbidden', 'Not allowed'); }
    var m = /^RBK\.(\d{1,20})\.(ok|ac|tree|up|stay|nest)\.([a-f0-9]{16})$/.exec(String(body.payload || ''));
    if (!m || !sameKey_(m[3], signed_('RBK.' + m[1] + '.' + m[2]))) throw err_('bad_link', 'Unknown button');
    var log = sheet_(LOG, LOG_HEAD), rows = rows_(log, LOG_HEAD.length), T = texts_(), idx = -1;
    rows.forEach(function (r, i) { if (String(r[L.book]).replace(/^'/, '') === m[1] && r[L.status] === 'sent') idx = i; });
    if (idx < 0) return { reply: t_(T, 'thanks_old', 'en') };
    var r = rows[idx], lang = String(r[L.lang]) || 'en', choice = m[2] === 'nest' ? 'stay' : m[2];
    if (!r[L.answer]) log.getRange(idx + 2, L.answer + 1, 1, 2).setValues([[choice, new Date()]]); // a tap delivered twice writes once
    return { reply: t_(T, 'thanks_' + choice, lang, { price: acPrice_(r[L.offers]) }), answer: choice, lang: lang };
  }

  // ---------- the desk (Check-in tab) ----------
  /** The AC price said to the guest: the mixed AC dorms, the women-only dorm (owner 28/12), or both. */
  function acPrice_(offers) {
    var o = ' ' + String(offers || '') + ' ', mixed = / ac /.test(o), w = / acw /.test(o);
    return w && !mixed ? money_(FEMALE_PRICE) : money_(AC_PRICE) + (w ? ' / ' + money_(FEMALE_PRICE) : '');
  }
  var LABEL = { ok: 'understood', ac: 'wants an AC bed (+30 000 / night)', tree: 'wants the Tree House', up: 'wants to see the double', stay: 'stays' };
  function labelOf_(a, offers) {
    if (a !== 'ac') return LABEL[a] || '';
    var o = ' ' + String(offers || '') + ' ', mixed = / ac /.test(o), w = / acw /.test(o);
    return w && !mixed ? 'wants an AC bed in the women-only dorm (+40 000 / night)' : w ? 'wants an AC bed (+30 000 / night; women-only dorm +40 000)' : LABEL.ac;
  }
  function deskList(body, ui) {
    ui.user(body.token);
    var since = Date.now() - 3 * 86400000, out = [];
    rows_(sheet_(LOG, LOG_HEAD), LOG_HEAD.length).forEach(function (r, i) {
      if (!(r[L.at] instanceof Date) || r[L.at].getTime() < since || r[L.status] === 'test' || r[L.status] === 'desk') return;
      var a = String(r[L.answer] || '');
      out.push({ row: i + 2, at: r[L.at].toISOString(), bookId: String(r[L.book]).replace(/^'/, ''), guest: String(r[L.guest]), room: String(r[L.room]),
        kind: String(r[L.kind]), status: String(r[L.status]), detail: String(r[L.detail] || ''), answer: a, label: labelOf_(a, r[L.offers]),
        todo: /^(ac|tree|up)$/.test(a) && !r[L.doneAt], doneBy: String(r[L.doneBy] || '') });
    });
    return { live: props_().getProperty('RB_LIVE') === 'yes', list: out.reverse() };
  }
  function deskDone(body, ui) {
    var u = ui.user(body.token), log = sheet_(LOG, LOG_HEAD), n = Number(body.row);
    if (!(n >= 2 && n <= log.getLastRow())) throw err_('not_found', 'Line not found');
    log.getRange(n, L.doneBy + 1, 1, 2).setValues([[u.name || u.username, new Date()]]);
    return { done: true };
  }

  // ---------- at the desk, when the check-in starts (owner 19/12): what to offer a Tree House / Flying Boat guest ----------
  var NAMES = { '460594': 'Twin Room', '460592': 'Bola Bola', '460593': 'Pillow Room', '460595': 'Tree House', '353329': 'Flying Boat',
    '353054': 'Familly Rabbit Cave', '353328': 'Gd Ma Female Dorm' };
  /** {show, kind, room, ac:[room names with a bed free every night left], tree, price, nights}; show = false for other rooms. */
  function deskOffer(body, ui) {
    ui.user(body.token);
    var id = String(body.bookId || '').replace(/[^0-9]/g, '');
    if (!id || typeof B24 === 'undefined' || !B24.booking) return { show: false };
    var b = B24.booking(id);
    if (!b || (String(b.roomId) !== TREE && String(b.roomId) !== BOAT)) return { show: false };
    var today = ymd_(new Date()), from = today > String(b.firstNight) ? today : String(b.firstNight), last = String(b.lastNight || from), o = {};
    try { o = (B24.offer(b.propId || '', from, last, 1, 0) || {}).rooms || {}; } catch (e) { o = {}; }
    var free = function (rid) { return o[rid] && o[rid].avail > 0; };
    return { show: true, kind: String(b.roomId) === BOAT ? 'flying_boat' : 'tree_house', room: NAMES[String(b.roomId)],
      ac: AC_DORMS.filter(free).map(function (rid) { return NAMES[rid]; }), tree: String(b.roomId) === BOAT && free(TREE),
      women: FEMALE_DORMS.filter(free).map(function (rid) { return NAMES[rid]; }), womenPrice: FEMALE_PRICE,
      price: AC_PRICE, nights: nightsBetween_(from, last) };
  }
  /** The receptionist ticks "Told the guest": a line in RB_Log (status desk), so the owner can see who does it. */
  function deskTold(body, ui) {
    var u = ui.user(body.token), id = String(body.bookId || '').replace(/[^0-9]/g, '');
    if (!id) throw err_('bad_payload', 'Booking?');
    var row = new Array(LOG_HEAD.length).fill('');
    row[L.at] = new Date(); row[L.book] = "'" + id; row[L.guest] = String(body.guest || '').slice(0, 80); row[L.room] = String(body.room || '').slice(0, 60);
    row[L.kind] = 'desk'; row[L.offers] = String(body.offers || '').slice(0, 60); row[L.status] = 'desk'; row[L.doneBy] = u.name || u.username; row[L.doneAt] = new Date();
    sheet_(LOG, LOG_HEAD).appendRow(row);
    return { told: true };
  }

  function handle(body, ui) {
    var a = String(body.action);
    if (a === 'rb_desk_offer') return deskOffer(body, ui);
    if (a === 'rb_desk_told') return deskTold(body, ui);
    if (a === 'rb_wa_answer') return waAnswer(body);
    if (a === 'rb_list') return deskList(body, ui);
    if (a === 'rb_done') return deskDone(body, ui);
    throw err_('unknown_action', 'Unknown action');
  }

  /** Editor: the tabs (texts written once), the 5-minute trigger. */
  function setup() {
    var sh = sheet_(TEXTS, ['Piece'].concat(LANGS)), have = {};
    rows_(sh, 1).forEach(function (r) { have[String(r[0])] = true; });
    var add = DEFAULTS.filter(function (d) { return !have[d[0]]; });
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, 1 + LANGS.length).setValues(add);
    sheet_(LOG, LOG_HEAD);
    var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'RB_tick'; });
    if (!has) ScriptApp.newTrigger('RB_tick').timeBased().everyMinutes(5).create();
    return 'RB_Texts (' + add.length + ' pieces added) and RB_Log ready; trigger RB_tick every 5 minutes ' + (has ? 'was already there' : 'installed') + '. ' +
      (props_().getProperty('RB_LIVE') === 'yes' ? 'LIVE: messages are sent.' : 'TEST MODE until the script property RB_LIVE = yes.');
  }
  /** Editor: the message a booking would get now (text and buttons), nothing sent. */
  function preview(bookId, lang) {
    var b = B24.booking(String(bookId));
    if (!b) return 'Booking not found';
    var m = compose_(b, String(b.guestFirstName || 'Anna'), lang || 'en', ymd_(new Date()), texts_(), '');
    return m ? m.kind + '\n\n' + m.text + '\n\n[' + m.buttons.map(function (x) { return x.title; }).join('] [') + ']' : 'Nothing for this room (or nothing free to offer, or the text is not written yet)';
  }
  return { handle: handle, tick: tick, setup: setup, preview: preview, compose: compose_, texts: texts_ };
})();

function RB_setup() { var r = RB.setup(); Logger.log(r); return r; }
/** Trigger (every 5 minutes): the room messages ~20 minutes after the check-in. */
function RB_tick() { var r = RB.tick(); Logger.log(r); return r; }
/** Editor: RB_preview('97591846') or RB_preview('97591846', 'fr'): what that booking would get, nothing sent. */
function RB_preview(bookId, lang) { var r = RB.preview(bookId, lang); Logger.log(r); return r; }
/** Real sending on / off from the editor (owner 19/12): touches only RB_LIVE, not the other script properties. */
function RB_goLive() { PropertiesService.getScriptProperties().setProperty('RB_LIVE', 'yes'); Logger.log('RB_LIVE = yes: messages are sent.'); }
function RB_stop() { PropertiesService.getScriptProperties().deleteProperty('RB_LIVE'); Logger.log('RB_LIVE removed: test mode.'); }

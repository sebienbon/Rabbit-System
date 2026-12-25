// Reception guides: one per screen, in English or Bahasa Indonesia, behind the "?" in the header.
// Only points at what is on the screen and explains it: the tour blocks every tap, so nothing
// is ever recorded. A step about something not on the screen right now (no damage today…) is left out.
import { startTour, onScreen } from './tour.js';

const $ = s => document.querySelector(s);
// The card whose heading starts with this text (sections have no ids of their own).
const sec = h => () => [...document.querySelectorAll('#main section.card')].find(c => (c.querySelector('h2')?.textContent || '').trim().startsWith(h)) || null;
const parentOf = s => () => $(s)?.parentElement || null;
// A heading of the Check-in card (its parts have no ids), and the first button of a kind there.
const h3 = t => () => [...document.querySelectorAll('.ci h3')].find(h => h.textContent.trim().startsWith(t)) || null;
const rowOf = s => () => $(s)?.closest('li') || null;
// The first one really on the screen; else the "⋯" of a line where it is kept (owner 15/12: rare actions behind "⋯").
const vis = (s, alt) => () => [...document.querySelectorAll(s)].find(e => e.getClientRects().length) || (alt && $(alt)) || null;
// Steps marked ALWAYS are shown even when their part is not on the screen today (then in the middle of the screen):
// the Check-in guide explains everything, also what only happens on some days (owner 01/12).
const ALWAYS = { always: true };

// [element, title EN, text EN, title ID, text ID]
const HEAD = [
  ['#sync', 'Connection', 'Green = everything is in the sheet. During an Internet cut keep working: everything is kept on this computer and sent by itself later.',
    'Koneksi', 'Hijau = semua sudah di sheet. Saat internet mati, tetap bekerja: semua disimpan di komputer ini dan dikirim otomatis nanti.'],
  ['.card.shift .figures', 'Cash of this shift', 'Cash at the opening, cash in and out since then, and what *should be in the box* now.',
    'Kas shift ini', 'Kas saat buka, uang masuk dan keluar sejak itu, dan berapa yang *seharusnya ada di kotak* sekarang.'],
  ['nav.tabs', 'The screens', 'One tab per job. A number on a tab = something waiting there. Each screen has its own guide: press *?* on it.',
    'Layar-layar', 'Satu tab untuk satu pekerjaan. Angka di tab = ada yang menunggu. Setiap layar punya panduan sendiri: tekan *?* di layar itu.'],
  ['#refreshBtn', 'Refresh', 'Just changed something in Beds24? Press *Refresh*: Beds24 and the sheet are read again now.',
    'Refresh', 'Baru mengubah sesuatu di Beds24? Tekan *Refresh*: Beds24 dan sheet dibaca ulang sekarang.'],
];

const SCREENS = {
  open: {
    en: 'Open the shift', id: 'Buka shift',
    steps: [
      [null, 'Start of your shift', 'Before anything else, count the cash box and open your shift. Every sale and expense goes into the shift that is open.',
        'Awal shift Anda', 'Sebelum yang lain, hitung kotak kas dan buka shift Anda. Semua penjualan dan pengeluaran masuk ke shift yang sedang buka.'],
      ['.figure', 'Last recorded', 'The cash the box should have, from the last shift that was closed.',
        'Terakhir tercatat', 'Uang yang seharusnya ada di kotak, dari shift terakhir yang ditutup.'],
      ['#cash', 'Count and type', 'Count the cash really in the box and type it. The difference with the last recorded amount shows right under it.',
        'Hitung dan ketik', 'Hitung uang yang benar-benar ada di kotak dan ketik. Selisih dengan jumlah terakhir muncul di bawahnya.'],
      ['#comment', 'Comment', 'A difference? Say why here (for example: change given to the bar).',
        'Komentar', 'Ada selisih? Tulis alasannya di sini (misalnya: kembalian diberikan ke bar).'],
      ['#openForm button.primary', 'Open my shift', 'Then *Open my shift*. Works without Internet too.',
        'Buka shift saya', 'Lalu *Open my shift*. Bisa juga tanpa internet.'],
    ],
  },
  sell: {
    en: 'Sell', id: 'Sell (Jual)',
    steps: [
      [null, 'Sell', 'Everything a guest buys is recorded here: services, transport, tours, masks and bikes.',
        'Sell (Jual)', 'Semua yang dibeli tamu dicatat di sini: layanan, transport, tur, masker dan sepeda.'],
      ...HEAD,
      ['.selltools .partners', 'Partners', 'Tours and transport done by partners: once a month, put their sales on one bill, print it, then record when it is paid. A number = sales not billed yet.',
        'Partners', 'Tur dan transport oleh partner: sebulan sekali, masukkan penjualannya ke satu tagihan, cetak, lalu catat saat dibayar. Angka = penjualan yang belum ditagih.'],
      ['#guestIn', '1. The guest', 'Type the first letters of the name and pick the guest. A guest not in Beds24 (walk-in)? Pick *New guest*. You can add several guests to the same sale.',
        '1. Tamu', 'Ketik huruf pertama nama dan pilih tamunya. Tamu tidak ada di Beds24 (walk-in)? Pilih *New guest*. Bisa beberapa tamu dalam satu penjualan.'],
      ['#prodIn', '2. The products', 'Tap a product to add it, tap again for one more. Search here when the list is long.',
        '2. Produk', 'Sentuh produk untuk menambah, sentuh lagi untuk satu lagi. Cari di sini kalau daftarnya panjang.'],
      ['#cart', '3. The sale', 'What you added. *−* / *+* changes the quantity, × removes a line. The price can be changed when needed.\nSnorkeling mask or bike: type or pick its *number* (SG…, B…). Qty = number of days.',
        '3. Penjualan', 'Yang sudah ditambahkan. *−* / *+* mengubah jumlah, × menghapus baris. Harga bisa diubah kalau perlu.\nMasker snorkeling atau sepeda: ketik atau pilih *nomornya* (SG…, B…). Jumlah = jumlah hari.'],
      [parentOf('[data-pay]'), '4. How the guest pays', '*Cash*, *Card*, *Transfer*.\n*Unpaid* = the guest pays later: it goes on the guest’s bill (Guest bills).\n*Paid to Partner* = the guest paid the partner directly.',
        '4. Cara tamu membayar', '*Cash*, *Card*, *Transfer*.\n*Unpaid* = tamu bayar nanti: masuk ke tagihan tamu (Guest bills).\n*Paid to Partner* = tamu sudah bayar langsung ke partner.'],
      ['#saleComment', 'Comment', 'Anything useful to know later (time of the shuttle, special price…).',
        'Komentar', 'Informasi yang berguna nanti (jam shuttle, harga khusus…).'],
      ['#recordSale', '5. Record sale', 'Records the sale. Without Internet it waits on this computer and is sent by itself. A mistake? Fix it in the *Shift* tab.',
        '5. Record sale', 'Mencatat penjualan. Tanpa internet, menunggu di komputer ini dan dikirim otomatis. Salah? Perbaiki di tab *Shift*.'],
      ['[data-sellview="comm"]', 'Commissions', 'See the commissions of this period, and give a tour to the colleague who really sold it.',
        'Komisi', 'Lihat komisi periode ini, dan berikan tur ke rekan yang benar-benar menjualnya.'],
      ['[data-sellview="acts"]', 'Tours & transport', 'Change the name, price or cost of a tour or transport, or add a new one.',
        'Tur & transport', 'Ubah nama, harga atau biaya tur atau transport, atau tambah yang baru.'],
    ],
  },
  sellcomm: {
    en: 'Commissions', id: 'Komisi',
    steps: [
      [null, 'Commissions', 'Each sale pays its seller *20% of its margin* (price − cost).',
        'Komisi', 'Setiap penjualan memberi penjualnya *20% dari margin* (harga − biaya).'],
      ['.extra h2 + p', 'Whose and when', 'The lines of this period (not marked Past in the sheet).',
        'Milik siapa dan kapan', 'Baris-baris periode ini (yang tidak bertanda Past di sheet).'],
      ['[data-give]', 'Give to…', 'A tour or transport sold by a colleague but recorded by you? *Give to…* moves it to them. The sheet emails the change.',
        'Give to…', 'Tur atau transport dijual rekan tapi Anda yang mencatat? *Give to…* memindahkannya ke rekan itu. Sheet mengirim email perubahannya.'],
      ['.extrahead .help', 'The rules', 'All the rules are here: point at the *?*.',
        'Aturan', 'Semua aturan ada di sini: arahkan ke *?*.'],
      ['[data-sellback]', 'Back to Sell', 'Back to the sale screen.', 'Kembali ke Sell', 'Kembali ke layar penjualan.'],
    ],
  },
  sellacts: {
    en: 'Tours & transport', id: 'Tur & transport',
    steps: [
      [null, 'Tours & transport', 'The tours and transports sold in Sell, from the sheet. A change here is a change for everybody.',
        'Tur & transport', 'Tur dan transport yang dijual di Sell, dari sheet. Perubahan di sini berlaku untuk semua orang.'],
      ['.alist', 'The list', 'Name, price to the guest, cost (what we pay the partner) and margin.',
        'Daftar', 'Nama, harga untuk tamu, biaya (yang kita bayar ke partner) dan margin.'],
      ['[data-actedit]', 'Edit', 'Change the name, price or cost. Every change is kept with the old values.',
        'Edit', 'Ubah nama, harga atau biaya. Setiap perubahan disimpan bersama nilai lamanya.'],
      ['[data-actadd]', 'Add', 'A new tour or transport.', 'Tambah', 'Tur atau transport baru.'],
      ['[data-sellback]', 'Back to Sell', 'Back to the sale screen.', 'Kembali ke Sell', 'Kembali ke layar penjualan.'],
    ],
  },
  bills: {
    en: 'Guest bills', id: 'Tagihan tamu',
    steps: [
      [null, 'Guest bills', 'What guests still have to pay: *Unpaid* sales and room nights not paid yet in Beds24.',
        'Tagihan tamu', 'Yang masih harus dibayar tamu: penjualan *Unpaid* dan malam kamar yang belum dibayar di Beds24.'],
      ['#billQ', 'Find a guest', 'Type a name to find the guest.', 'Cari tamu', 'Ketik nama untuk mencari tamu.'],
      ['ul.glist', 'Open bills', 'Every guest who owes something, with the amount. Tap a guest to see and collect the bill.',
        'Tagihan terbuka', 'Setiap tamu yang punya utang, dengan jumlahnya. Sentuh tamu untuk melihat dan menerima pembayaran.'],
      ['[data-newguest]', '+ New guest', 'A guest not in Beds24 (walk-in, food, Sunset Boat…): create them here, then sell in Sell.',
        '+ New guest', 'Tamu yang tidak ada di Beds24 (walk-in, makanan, Sunset Boat…): buat di sini, lalu jual di Sell.'],
      ['.helprow .help', 'Rules with Beds24', 'New night or extension → always in Beds24.\nGuest pays right away → record it in Beds24 only.\nGuest pays later → here only.\n*Never change a payment in Beds24*: fix it here.',
        'Aturan dengan Beds24', 'Malam baru atau perpanjangan → selalu di Beds24.\nTamu langsung bayar → catat di Beds24 saja.\nTamu bayar nanti → di sini saja.\n*Jangan pernah mengubah pembayaran di Beds24*: perbaiki di sini.'],
    ],
  },
  bill: {
    en: 'A guest’s bill', id: 'Tagihan seorang tamu',
    steps: [
      [null, 'The bill of one guest', 'Everything this guest still has to pay.', 'Tagihan satu tamu', 'Semua yang masih harus dibayar tamu ini.'],
      ['#payForm h3', 'Tick what is paid now', 'Tick the lines the guest pays now. All of them, or only some.',
        'Centang yang dibayar sekarang', 'Centang baris yang dibayar tamu sekarang. Semua, atau hanya sebagian.'],
      [parentOf('[data-bpay]'), 'How', 'Choose how the guest pays.', 'Cara bayar', 'Pilih cara tamu membayar.'],
      ['#payForm button.primary', 'Record payment', 'Records the payment. Room payments go to Beds24 by themselves: *never record them in Beds24 too*.',
        'Record payment', 'Mencatat pembayaran. Pembayaran kamar masuk ke Beds24 otomatis: *jangan dicatat lagi di Beds24*.'],
      ['[data-back]', 'All bills', 'Back to the list of guests.', 'Semua tagihan', 'Kembali ke daftar tamu.'],
    ],
  },
  expenses: {
    en: 'Expenses', id: 'Pengeluaran',
    steps: [
      [null, 'Expenses', 'Money paid out for the hotel: restaurant, maintenance, cleaning, laundry…',
        'Pengeluaran', 'Uang yang dibayar untuk hotel: restoran, perawatan, kebersihan, laundry…'],
      [parentOf('[data-item]'), 'What for', 'Pick what it is for. *Others* = anything else (say what in the comment).',
        'Untuk apa', 'Pilih untuk apa. *Others* = lainnya (tulis apa di komentar).'],
      ['#expAmount', 'Amount', 'The amount paid.', 'Jumlah', 'Jumlah yang dibayar.'],
      [parentOf('[data-epay]'), 'Paid with', '*Cash* from the box, *Card*, *Transfer*, or *Unpaid* (we pay later).',
        'Dibayar dengan', '*Cash* dari kotak, *Card*, *Transfer*, atau *Unpaid* (kita bayar nanti).'],
      ['#expDate', 'Date', 'Today by default. Change it only for an expense of another day.', 'Tanggal', 'Hari ini otomatis. Ubah hanya untuk pengeluaran hari lain.'],
      ['#expComment', 'Comment', 'What exactly, and for whom.', 'Komentar', 'Apa tepatnya, dan untuk siapa.'],
      ['#expForm button.primary', 'Record expense', 'Records it. Cash expenses lower what should be in the box.',
        'Record expense', 'Mencatatnya. Pengeluaran cash mengurangi uang yang seharusnya ada di kotak.'],
      [sec('Expenses in this shift'), 'In this shift', 'Your expenses of this shift. A mistake? Edit or delete it here while your shift is open.',
        'Di shift ini', 'Pengeluaran Anda di shift ini. Salah? Edit atau hapus di sini selama shift Anda masih buka.'],
    ],
  },
  cash: {
    en: 'Cash box', id: 'Kotak kas',
    steps: [
      [null, 'Cash box', 'Money in the box that is not a sale or an expense: *phantom cash* and *cash supply*.',
        'Kotak kas', 'Uang di kotak yang bukan penjualan atau pengeluaran: *phantom cash* dan *cash supply*.'],
      ['[data-kind="given"]', 'Cash not given', 'Change we still owe someone: the money is in the box but is not ours.',
        'Cash not given', 'Kembalian yang masih kita utang ke seseorang: uangnya di kotak tapi bukan milik kita.'],
      ['[data-kind="received"]', 'Cash not received', 'Money someone still owes us: it is missing from the box.',
        'Cash not received', 'Uang yang masih diutang seseorang ke kita: tidak ada di kotak.'],
      ['#phComment', 'Who and why', 'Always say who and why (for example: change for Elias, room 3).',
        'Siapa dan kenapa', 'Selalu tulis siapa dan kenapa (misalnya: kembalian untuk Elias, kamar 3).'],
      [sec('Cash supply'), 'Cash supply', 'Cash taken from the reception/bar safe and put in the box, for change. A mistake: a manager deletes it and records it again.',
        'Cash supply', 'Uang yang diambil dari brankas resepsi/bar dan dimasukkan ke kotak, untuk kembalian. Salah: manajer menghapus dan mencatat ulang.'],
      ['#kbCard', 'Kasbon', 'Advance on salary, in cash from the *reception/bar safe*. From the *15th* of the month, up to the limit per person (Rp 800.000 now). The person on shift may give one to himself. From the safe; another way to pay only by Seb or a manager.\nNeeds the Internet: the limit is checked on the sheet.',
        'Kasbon', 'Uang muka gaji, tunai dari *brankas resepsi/bar*. Mulai tanggal *15*, sampai batas per orang (sekarang Rp 800.000). Yang sedang shift boleh memberi kasbon ke dirinya sendiri. Dari brankas; cara bayar lain hanya oleh Seb atau manajer.\nPerlu internet: batasnya dicek di sheet.'],
      ['#kbStaff', 'Who and how much', 'Choose the person: the list shows how much each one can still receive this month. Then the amount, and *Give kasbon*.',
        'Siapa dan berapa', 'Pilih orangnya: daftar menunjukkan berapa yang masih bisa diterima bulan ini. Lalu jumlahnya, dan *Give kasbon*.'],
      [null, 'The voucher', 'From the reception/bar safe: write a *voucher (bon)* by hand (date, name, amount), *both of you sign it*, and put it in the safe: it is the ticket of this money for the safe count. Nothing prints.',
        'Bon', 'Dari brankas resepsi/bar: tulis *bon* dengan tangan (tanggal, nama, jumlah), *kalian berdua tanda tangan*, lalu masukkan ke brankas: itu tiket uang ini untuk hitungan brankas. Tidak ada yang dicetak.', ALWAYS],
      [null, 'The limit', 'Seb or a manager can change the limit per person per month (*Save the limit*, under the list).',
        'Batas', 'Seb atau manajer bisa mengubah batas per orang per bulan (*Save the limit*, di bawah daftar).', ALWAYS],
      [null, 'More, or before the 15th', 'Only Seb or a manager can allow it: *+ Allow an exception* (who, how much more, until when, why). Then the desk can give it until that day.',
        'Lebih, atau sebelum tanggal 15', 'Hanya Seb atau manajer yang bisa mengizinkan: *+ Allow an exception* (siapa, berapa lagi, sampai kapan, kenapa). Lalu resepsi bisa memberikannya sampai hari itu.', ALWAYS],
      [sec('Not solved yet'), 'Not solved yet', 'Phantom cash still open. When the money is given or received, press *Solved*.',
        'Belum selesai', 'Phantom cash yang masih terbuka. Kalau uangnya sudah diberikan atau diterima, tekan *Solved*.'],
      ['#scCard', 'Count of the safe', 'At the end of the month (the 1st, at the shift handover): *Count the safe* opens the count of the reception/bar safe here. The last count is written on this card. A count started stays open: *Continue the count*.',
        'Hitung brankas', 'Di akhir bulan (tanggal 1, saat ganti shift): *Count the safe* membuka hitung brankas resepsi/bar di sini. Hitungan terakhir tertulis di kartu ini. Hitungan yang sudah dimulai tetap terbuka: *Continue the count*.'],
    ],
  },
  safe: {
    en: 'Safe count', id: 'Hitung brankas',
    steps: [
      [null, 'Count of the reception/bar safe', 'At the end of the month (sometimes of the week): count everything in the reception/bar safe and compare it with the system.\nThe guide only explains: nothing is recorded while it runs.',
        'Hitung brankas resepsi/bar', 'Di akhir bulan (kadang akhir minggu): hitung semua isi brankas resepsi/bar dan bandingkan dengan sistem.\nPanduan ini hanya menjelaskan: tidak ada yang tersimpan.'],
      ['[data-sc="start"]', 'Start', 'To be done normally *at the shift handover*, so that if several receptionists are working, they can *all count together*. Write the other receptionists\' names, then *Start the count*. The period goes from the last count to now. Needs the Internet.',
        'Mulai', 'Biasanya dilakukan *saat pergantian shift*, supaya kalau ada beberapa resepsionis yang bekerja, mereka bisa *menghitung bersama*. Tulis nama resepsionis lainnya, lalu *Start the count*. Periodenya dari hitungan terakhir sampai sekarang. Perlu internet.'],
      [null, '1. Count blind', 'Take out every envelope and ticket. Type *each ticket* as written on it: date, kind (bar money in, reception money in, cash supply out, kasbon out), amount. Then count *all the cash*.\nYou do not see what the system expects until you send: count honestly.',
        '1. Hitung tanpa melihat', 'Keluarkan semua amplop dan tiket. Ketik *setiap tiket* seperti tertulis: tanggal, jenis (uang bar masuk, uang resepsi masuk, cash supply keluar, kasbon keluar), jumlah. Lalu hitung *semua uang tunai*.\nAnda tidak melihat angka sistem sebelum mengirim: hitung dengan jujur.', ALWAYS],
      ['.scadd', 'Add a ticket', 'One button per kind of ticket. A mistake in a line: change it, or *Remove*.',
        'Tambah tiket', 'Satu tombol per jenis tiket. Salah di satu baris: ubah, atau *Remove*.'],
      ['#scCash', 'Cash counted', 'All the cash in the safe now (0 if it is empty).',
        'Uang dihitung', 'Semua uang tunai di brankas sekarang (0 kalau kosong).'],
      [null, '2. Sign the first count', 'After *Send the count*, your first count is kept for ever and *prints at once*: *both sign it, even if there are differences*. It shows what you counted before seeing the system.',
        '2. Tanda tangani hitungan pertama', 'Setelah *Send the count*, hitungan pertama disimpan selamanya dan *langsung tercetak*: *keduanya tanda tangan, meskipun ada selisih*. Itu menunjukkan apa yang dihitung sebelum melihat sistem.', ALWAYS],
      [null, '3. The differences', 'Then each difference shows with the *time*, the *person* and *where it came from* (bar POS or reception):\n· no ticket found · a ticket with nothing in the system · amounts that differ · the cash itself.',
        '3. Selisih', 'Lalu setiap selisih muncul dengan *jam*, *orang* dan *asalnya* (POS bar atau resepsi):\n· tiket tidak ditemukan · tiket tanpa catatan di sistem · jumlah berbeda · uang tunainya sendiri.', ALWAYS],
      [null, '4. Look for your mistakes', 'First look again: an envelope at the back of the safe, a ticket typed twice, a wrong date or kind. *Fix my count* to change the tickets or the cash: every change is noted.\nWhat you cannot find: write what happened and *Save*. Not explained = Seb sees it in red.',
        '4. Cari kesalahan Anda', 'Cek lagi dulu: amplop di belakang brankas, tiket diketik dua kali, tanggal atau jenis salah. *Fix my count* untuk mengubah tiket atau uang: setiap perubahan dicatat.\nYang tidak ditemukan: tulis apa yang terjadi dan *Save*. Tidak dijelaskan = Seb melihatnya merah.', ALWAYS],
      [null, '5. Finish and sign again', 'Write the cash given to Seb; the rest stays in the safe and starts the next count. *Finish and print*: the *corrected count* prints, with your explanations. *Both sign it again*. Seb gets the money and *both sheets*.',
        '5. Selesai dan tanda tangan lagi', 'Tulis uang yang diberikan ke Seb; sisanya tetap di brankas dan menjadi awal hitungan berikutnya. *Finish and print*: *hitungan yang diperbaiki* tercetak, dengan penjelasan Anda. *Keduanya tanda tangan lagi*. Seb menerima uang dan *kedua lembar*.', ALWAYS],
      ['.schist', 'Last counts', 'The finished counts: *Print first count* / *Print corrected count* again, and for Seb or a manager *Mark as checked*.',
        'Hitungan terakhir', 'Hitungan yang sudah selesai: *Print* lagi, dan untuk Seb atau manajer *Mark as checked*.'],
    ],
  },
  partners: {
    en: 'Partners', id: 'Partner',
    steps: [
      [null, 'Partners', 'Tours and transport done by partners: we bill them together, then record the payment.',
        'Partner', 'Tur dan transport oleh partner: kita buat tagihannya bersama, lalu catat pembayarannya.'],
      ['.plist', '1. Choose a partner', 'A number on a partner = sales not billed yet. Tap it.',
        '1. Pilih partner', 'Angka di partner = penjualan yang belum ditagih. Sentuh partnernya.'],
      [() => sec('Choose a partner')() || [...document.querySelectorAll('#main section.card')].find(c => /not billed yet/.test(c.querySelector('h2')?.textContent || '')) || null, '2. The sales to bill', 'Tick the sales to put on the bill, check the *cost*, then *Create bill*. Tap other partners to put them on the same bill.',
        '2. Penjualan untuk ditagih', 'Centang penjualan untuk tagihan, cek *cost*-nya, lalu *Create bill*. Sentuh partner lain untuk memasukkannya ke tagihan yang sama.'],
      [sec('Bills waiting for payment'), '3. Bills waiting for payment', 'Open a bill: *Paid…* when the money is paid or received, *Print* to give it to the partner, *Delete bill* if it is wrong.',
        '3. Tagihan menunggu pembayaran', 'Buka tagihan: *Paid…* kalau uangnya sudah dibayar atau diterima, *Print* untuk diberikan ke partner, *Delete bill* kalau salah.'],
    ],
  },
  card: {
    en: 'Card', id: 'Kartu',
    steps: [
      [null, 'Card terminal settlement', 'Once a day, settle the card terminal, then type what it printed here.',
        'Settlement mesin kartu', 'Sekali sehari, lakukan settlement di mesin kartu, lalu ketik hasil cetaknya di sini.'],
      ['#cs1', 'Settlement 1', 'The total printed by the terminal.', 'Settlement 1', 'Total yang dicetak mesin.'],
      ['#cs2', 'Settlement 2', 'Only if the terminal printed a second settlement.', 'Settlement 2', 'Hanya jika mesin mencetak settlement kedua.'],
      ['#clocal', 'Local cards', 'Local cards have no 3% fee: type their total and name the guests in the comment.',
        'Kartu lokal', 'Kartu lokal tidak kena biaya 3%: ketik totalnya dan tulis nama tamunya di komentar.'],
      ['#cardForm button.primary', 'Send settlement', 'The sheet compares with the card payments recorded. A big difference sends an alert to the managers.',
        'Send settlement', 'Sheet membandingkan dengan pembayaran kartu yang tercatat. Selisih besar mengirim peringatan ke manajer.'],
      [sec('Card payments since then'), 'Card payments since then', 'The card payments recorded since the last settlement: they should match the terminal.',
        'Pembayaran kartu sejak itu', 'Pembayaran kartu yang tercatat sejak settlement terakhir: harus sama dengan mesin.'],
    ],
  },
  bar: {
    en: 'Bar cash-out', id: 'Bar cash-out',
    steps: [
      [null, 'Bar cash-out', 'Cash taken out of the bar cash at the end of the day.', 'Bar cash-out', 'Uang yang diambil dari kas bar di akhir hari.'],
      ['#barAmount', 'Amount', 'The amount taken out of the bar.', 'Jumlah', 'Jumlah yang diambil dari bar.'],
      ['#barForm button.primary', 'Record', 'Records the cash-out.', 'Catat', 'Mencatat cash-out.'],
      [sec('Last bar cash-outs'), 'Last two weeks', 'The cash-outs of the last two weeks.', 'Dua minggu terakhir', 'Cash-out dua minggu terakhir.'],
    ],
  },
  gear: {
    en: 'Gear', id: 'Gear',
    steps: [
      [null, 'Masks and bikes', 'Where each snorkeling mask and bike is. A rental is recorded in *Sell* with its number.',
        'Masker dan sepeda', 'Posisi setiap masker snorkeling dan sepeda. Penyewaan dicatat di *Sell* dengan nomornya.'],
      [sec('Out now'), 'Out now', 'What is out, with whom and until when. Late = red. A WhatsApp button reminds the guest.',
        'Sedang keluar', 'Yang sedang keluar, dengan siapa dan sampai kapan. Terlambat = merah. Tombol WhatsApp mengingatkan tamu.'],
      [sec('Return'), 'Return', 'A guest brings a mask or bike back to the desk: type or pick its number, check its condition, *Record return*. A late return shows how late, with *Waive it* first.',
        'Pengembalian', 'Tamu mengembalikan masker atau sepeda ke resepsi: ketik atau pilih nomornya, cek kondisinya, *Record return*. Pengembalian terlambat menunjukkan berapa lama, dengan *Waive it* di depan.'],
      [sec('Volunteer'), 'Volunteer', 'A free outing without a sale (a volunteer): record which numbers go out.',
        'Volunteer', 'Pemakaian gratis tanpa penjualan (volunteer): catat nomor yang keluar.'],
      [sec('Differences to solve together'), 'Differences', 'What the gear staff counted does not match the records. Check it with them: each side confirms, then it closes. *Checked · all* closes many at once.',
        'Selisih', 'Hitungan staf gear tidak cocok dengan catatan. Cek bersama mereka: masing-masing konfirmasi, lalu selisih tertutup. *Checked · all* menutup banyak sekaligus.'],
      [sec('Status of masks'), 'Status of masks & bikes', 'Broken ones cannot be rented. Repaired? *Repaired · back in stock*. Tap a number to mark it broken or missing a part. The gear staff can do the same in their app (*Kondisi barang*).',
        'Kondisi masker & sepeda', 'Yang rusak tidak bisa disewa. Sudah diperbaiki? *Repaired · back in stock*. Sentuh nomor untuk menandai rusak atau ada bagian hilang. Staf gear bisa melakukan hal yang sama di aplikasinya (*Kondisi barang*).'],
      [sec('Damage to decide'), 'Damage to decide', 'Broken or missing part: charge the guest (an Unpaid line on their bill), don’t charge, or keep it for later.',
        'Kerusakan', 'Rusak atau ada bagian hilang: tagih tamu (baris Unpaid di tagihannya), tidak ditagih, atau putuskan nanti.'],
      [sec('Evening check'), 'Evening check', 'Every evening around 20:00 the gear staff count everything in their app (*Cek malam*). Not done = reminder here.',
        'Cek malam', 'Setiap malam sekitar jam 20:00 staf gear menghitung semuanya di aplikasi mereka (*Cek malam*). Belum dilakukan = pengingat di sini.'],
    ],
  },
  // The whole app in one guide (owner 01/12): every tab, the day at the desk, the golden rules.
  app: {
    en: 'The whole app', id: 'Seluruh aplikasi',
    steps: [
      [null, 'The reception app', 'Everything about money and guests at the desk is recorded here: check-in, sales, guest bills, expenses, the cash box, partners, card, bar and gear.\nEverything goes into the Google Sheet of the hostel; room bookings stay in Beds24.\nThis guide shows the whole app. Each screen also has its own detailed guide: *?* at the top right.',
        'Aplikasi resepsionis', 'Semua tentang uang dan tamu di resepsi dicatat di sini: check-in, penjualan, tagihan tamu, pengeluaran, kotak kas, partner, kartu, bar dan gear.\nSemua masuk ke Google Sheet hostel; pemesanan kamar tetap di Beds24.\nPanduan ini menunjukkan seluruh aplikasi. Setiap layar juga punya panduan detail sendiri: *?* di kanan atas.'],
      [null, 'Logging in', 'Tap *your own name* and type *your own password*. Never work under someone else’s name: every line written says who did it.\nA manager on the reception computer always types the password again, so nobody keeps manager rights by mistake.\nYour password is forgotten? Ask a manager.',
        'Masuk', 'Sentuh *nama Anda sendiri* dan ketik *password Anda sendiri*. Jangan pernah bekerja dengan nama orang lain: setiap baris mencatat siapa yang melakukannya.\nManajer di komputer resepsi selalu mengetik ulang password, supaya tidak ada yang tetap punya hak manajer karena lupa.\nLupa password? Tanya manajer.', ALWAYS],
      ...HEAD,
      ['[data-tab="checkin"]', 'Check-in', 'Guests arriving, staying and leaving: the check-in with the passport on the guest’s phone, *In* / *Out* for the housekeeping, the room cleaning question, *Extend* (more nights in Beds24) and volunteers.',
        'Check-in', 'Tamu yang datang, menginap dan pergi: check-in dengan paspor di ponsel tamu, *In* / *Out* untuk housekeeping, pertanyaan pembersihan kamar, *Extend* (tambah malam di Beds24) dan relawan.'],
      ['[data-tab="sell"]', 'Sell', 'Everything a guest buys: services, transport, tours, snorkeling masks and bikes. Paid now (cash, card, transfer) or *Unpaid* = on the guest’s bill.\nAlso: your commissions, and the list of tours and transports.',
        'Sell (Jual)', 'Semua yang dibeli tamu: layanan, transport, tur, masker snorkeling dan sepeda. Dibayar sekarang (cash, kartu, transfer) atau *Unpaid* = masuk tagihan tamu.\nJuga: komisi Anda, dan daftar tur dan transport.'],
      ['[data-tab="bills"]', 'Guest bills', 'What each guest still owes: *Unpaid* sales and room nights not paid in Beds24. The guest pays here before leaving.\n*+ New guest* for someone who is not in Beds24.',
        'Tagihan tamu', 'Yang masih diutang setiap tamu: penjualan *Unpaid* dan malam kamar yang belum dibayar di Beds24. Tamu membayar di sini sebelum pergi.\n*+ New guest* untuk orang yang tidak ada di Beds24.'],
      ['[data-tab="expenses"]', 'Expenses', 'Money paid out for the hostel (restaurant, maintenance, cleaning, laundry…). A cash expense lowers what should be in the box.',
        'Pengeluaran', 'Uang yang dibayar untuk hostel (restoran, perawatan, kebersihan, laundry…). Pengeluaran cash mengurangi uang yang seharusnya ada di kotak.'],
      ['[data-tab="cash"]', 'Cash box', 'Money in the box that is not a sale or an expense: change we still owe someone, money someone owes us (*phantom cash*), cash taken from the safe for change (*cash supply*), the *kasbon* (advance on salary), and the *count of the reception/bar safe* (end of the month: *Count the safe*, blind, then explain the differences; the sheet prints to sign).',
        'Kotak kas', 'Uang di kotak yang bukan penjualan atau pengeluaran: kembalian yang masih kita utang, uang yang diutang ke kita (*phantom cash*), uang dari brankas untuk kembalian (*cash supply*), *kasbon* (uang muka gaji), dan *hitung brankas resepsi/bar* (akhir bulan: *Count the safe*, tanpa melihat angka sistem, lalu jelaskan selisihnya; lembarnya dicetak untuk ditandatangani).'],
      ['[data-tab="gear"]', 'Gear', 'Where each mask and bike is: out now, returns, late ones, broken ones, damage to charge, and the evening check of the gear staff.',
        'Gear', 'Posisi setiap masker dan sepeda: yang keluar, pengembalian, yang terlambat, yang rusak, kerusakan yang ditagih, dan cek malam staf gear.'],
      ['[data-tab="close"]', 'Shift', 'Everything recorded in your shift (*Edit*, *Delete* or *Refund* a line while it is open), the *card settlement*, the *bar cash-out*, and at the bottom: count the box and close. No closing with card payments not settled. Only the person of the shift or a manager can close it. Needs Internet.\n*Partners* is a button in *Sell*; the *count of the safe* is in *Cash box*.',
        'Shift', 'Semua yang dicatat di shift Anda (*Edit*, *Delete* atau *Refund* baris selama masih buka), *settlement kartu*, *bar cash-out*, dan di bawah: hitung kotak dan tutup. Tidak bisa tutup kalau ada pembayaran kartu yang belum di-settle. Hanya orang yang punya shift atau manajer yang bisa menutupnya. Perlu internet.\n*Partners* ada di tombol di *Sell*; *hitung brankas* ada di *Cash box*.'],
      ['.gearnote', 'Reminders', 'A yellow line like this one = something to do now (gear evening check not done, a difference to solve). Its button opens the right screen.',
        'Pengingat', 'Baris kuning seperti ini = ada yang harus dilakukan sekarang (cek malam gear belum, selisih yang harus diselesaikan). Tombolnya membuka layar yang tepat.'],
      [null, 'Your day at the desk', '*Start*: count the cash box, open your shift.\n*Morning*: guests leaving → *Out* when they left with the bags; their bills paid before they go.\n*All day*: check-ins, sales, cleaning question to the guests who stay, expenses with a comment.\n*Before closing*: card settlement (tab *Shift*).\n*Evening*: around 20:00 the gear staff count the gear; bar cash-out.\n*End*: count the box, close your shift.',
        'Hari Anda di resepsi', '*Mulai*: hitung kotak kas, buka shift.\n*Pagi*: tamu yang pergi → *Out* saat sudah pergi dengan tasnya; tagihannya dibayar sebelum pergi.\n*Sepanjang hari*: check-in, penjualan, pertanyaan pembersihan ke tamu yang menginap, pengeluaran dengan komentar.\n*Sebelum tutup*: settlement kartu (tab *Shift*).\n*Malam*: sekitar 20:00 staf gear menghitung gear; bar cash-out.\n*Akhir*: hitung kotak, tutup shift.', ALWAYS],
      [null, 'Golden rules', '1. New night or extension → always in Beds24 (or *Extend* in Check-in).\n2. Guest pays the room right away → record it in Beds24 only. Guest pays later → here only.\n3. *Never change a payment in Beds24*: fix it here.\n4. Every money difference gets a comment: who and why.\n5. A mistake → fix it in the *Shift* tab, never by recording the opposite.',
        'Aturan emas', '1. Malam baru atau perpanjangan → selalu di Beds24 (atau *Extend* di Check-in).\n2. Tamu langsung bayar kamar → catat di Beds24 saja. Tamu bayar nanti → di sini saja.\n3. *Jangan pernah mengubah pembayaran di Beds24*: perbaiki di sini.\n4. Setiap selisih uang diberi komentar: siapa dan kenapa.\n5. Salah → perbaiki di tab *Shift*, jangan mencatat kebalikannya.', ALWAYS],
      [null, 'Internet cut', 'Keep working: sales, expenses and payments are kept on this computer and sent by themselves when the Internet is back (the line at the top turns green).\nWhat needs the Internet: check-in, Extend, closing the shift, logging in for the first time on a computer.\nA red box *the sheet did not accept* → tell a manager.',
        'Internet mati', 'Tetap bekerja: penjualan, pengeluaran dan pembayaran disimpan di komputer ini dan dikirim sendiri saat internet kembali (garis di atas jadi hijau).\nYang perlu internet: check-in, Extend, menutup shift, login pertama kali di sebuah komputer.\nKotak merah *the sheet did not accept* → beri tahu manajer.', ALWAYS],
      ['#posBtn', 'Bar POS', 'Opens the bar POS in a new window, already logged in with your name. Without Internet it still opens: log in there with your PIN.',
        'Bar POS', 'Membuka POS bar di jendela baru, sudah masuk dengan nama Anda. Tanpa internet tetap terbuka: masuk di sana dengan PIN Anda.'],
      ['#logout', 'Log out', 'Leaving the desk, or another person takes over? *Log out*. Your shift stays open until it is closed.',
        'Keluar', 'Meninggalkan resepsi, atau orang lain mengambil alih? *Log out*. Shift Anda tetap terbuka sampai ditutup.'],
    ],
  },
  checkin: {
    en: 'Check-in', id: 'Check-in',
    steps: [
      [null, 'Check-in', 'Everything about guests arriving, staying and leaving: the check-in with the passport, In / Out for the housekeeping, the room cleaning question, Extend, and volunteers.\nThe guide only explains: nothing is recorded while it runs.',
        'Check-in', 'Semua tentang tamu yang datang, menginap dan pergi: check-in dengan paspor, In / Out untuk housekeeping, pertanyaan pembersihan kamar, Extend, dan relawan.\nPanduan ini hanya menjelaskan: tidak ada yang tersimpan selama panduan berjalan.'],
      ...HEAD,
      [null, 'How a check-in works', '1. You pick the booking here and tap *Start check-in*.\n2. Each guest scans the QR code on the desk *with the phone camera* and fills in their own phone: name, passport photo, passport number, WhatsApp.\n3. You see each person arrive live, check the photo against the person in front of you, then tap *Check in*.\nOne check-in at a time at the desk.',
        'Cara check-in', '1. Anda pilih pemesanan di sini dan tekan *Start check-in*.\n2. Setiap tamu memindai kode QR di meja *dengan kamera ponsel* dan mengisi di ponselnya sendiri: nama, foto paspor, nomor paspor, WhatsApp.\n3. Anda melihat setiap orang masuk secara langsung, cocokkan foto dengan orang di depan Anda, lalu tekan *Check in*.\nHanya satu check-in sekaligus di meja.'],
      ['a[href="checkin-qr.html"]', 'The desk QR code', 'Opens the QR code to print and put on the desk. It never changes: print it once. Lost or damaged? Print it again here.',
        'Kode QR meja', 'Membuka kode QR untuk dicetak dan ditaruh di meja. Tidak pernah berubah: cetak sekali saja. Hilang atau rusak? Cetak lagi di sini.'],
      ['#ciReload', 'Refresh', 'Reads Beds24 and the sheet again: a booking just made or changed in Beds24, a guest who answered for the cleaning… The list also updates itself every minute.',
        'Refresh', 'Membaca ulang Beds24 dan sheet: pemesanan yang baru dibuat atau diubah di Beds24, tamu yang menjawab soal pembersihan… Daftar juga diperbarui sendiri setiap menit.'],
      [h3('Leaving today'), 'Leaving today', 'Guests whose last night was last night. When the guest has left *with the bags*, tap *Out*: the housekeeping sees at once that the room can be cleaned.',
        'Pergi hari ini', 'Tamu yang malam terakhirnya tadi malam. Saat tamu sudah pergi *dengan tasnya*, tekan *Out*: housekeeping langsung tahu kamar bisa dibersihkan.', ALWAYS],
      [rowOf('[data-hk="out"]'), 'Out', '*Out* = the guest has left. The time and your name are written.\nTapped by mistake? *Undo* next to it.',
        'Out', '*Out* = tamu sudah pergi. Jam dan nama Anda dicatat.\nSalah tekan? *Undo* di sebelahnya.', ALWAYS],
      [null, 'Forgot to tap Out?', 'From *14:00* (check-out time) a guest nobody tapped is counted as gone for the housekeeping. Still tap *Out* when you can: it is more precise, and the cleaning can start earlier.',
        'Lupa tekan Out?', 'Mulai *14:00* (jam check-out) tamu yang tidak ditekan dianggap sudah pergi oleh housekeeping. Tetap tekan *Out* kalau bisa: lebih tepat, dan pembersihan bisa mulai lebih awal.', ALWAYS],
      [h3('Staying'), 'Staying · room cleaning', 'Guests who stay. Every 3 days their room is due for cleaning: ask the guest first. Rooms due today are at the top; the others are under *Other guests staying*.',
        'Menginap · pembersihan kamar', 'Tamu yang menginap. Setiap 3 hari kamarnya dijadwalkan dibersihkan: tanya tamunya dulu. Kamar yang dijadwalkan hari ini ada di atas; yang lain di bawah *Other guests staying*.'],
      ['[data-wa]', 'WhatsApp', 'Opens WhatsApp Web with a ready message and a link: the guest answers *yes* or *no* on their phone, and the answer shows here by itself.\nThen say if the message left: *Yes, sent* or *No*.\nWhatsApp Web must be connected on this computer to the hostel phone (Linked devices).',
        'WhatsApp', 'Membuka WhatsApp Web dengan pesan siap kirim dan tautan: tamu menjawab *ya* atau *tidak* di ponselnya, dan jawabannya muncul di sini sendiri.\nLalu katakan apakah pesan terkirim: *Yes, sent* atau *No*.\nWhatsApp Web harus terhubung di komputer ini ke ponsel hostel (Perangkat tertaut).'],
      ['[data-wanum]', 'No number', 'No WhatsApp number known for this guest: tap *+ Number* and type it with the country code.',
        'Tidak ada nomor', 'Nomor WhatsApp tamu ini tidak diketahui: tekan *+ Number* dan ketik dengan kode negara.'],
      ['[data-clean]', 'Yes / No', 'The guest answered you face to face or in WhatsApp? Tap *Yes* (clean) or *No* (no cleaning). The housekeeping app gets it. *Undo* to change.',
        'Yes / No', 'Tamu menjawab langsung atau lewat WhatsApp? Tekan *Yes* (bersihkan) atau *No* (tidak dibersihkan). Aplikasi housekeeping menerimanya. *Undo* untuk mengubah.'],
      [vis('[data-ex]', '.ci .ciblk.dep .cimore > summary'), 'Extend', 'The guest wants more nights: tap *Extend* (behind *⋯* on today’s lines), choose the number of nights. The app looks in Beds24: same bed, another bed in the same room, or another free room, with the direct price.\nThen *Book the extension*: a new booking is made in Beds24, *Unpaid* at the reception on its day.',
        'Extend (perpanjang)', 'Tamu ingin tambah malam: tekan *Extend*, pilih jumlah malam. Aplikasi mencari di Beds24: kasur yang sama, kasur lain di kamar yang sama, atau kamar lain yang kosong, dengan harga langsung.\nLalu *Book the extension*: pemesanan baru dibuat di Beds24, *Unpaid* di resepsionis pada harinya.', ALWAYS],
      [h3('Other extensions'), 'Extensions · last 24 h', 'The extensions made here or by the guest from the QR code in the room. *Test mode* = nothing was really booked in Beds24.',
        'Perpanjangan · 24 jam terakhir', 'Perpanjangan yang dibuat di sini atau oleh tamu dari kode QR di kamar. *Test mode* = tidak ada yang benar-benar dipesan di Beds24.'],
      [h3('Volunteers'), 'Volunteers and guests without a booking', 'People who are not in Beds24 (volunteer centre…), until their last day.\n*Change last day*: they stay longer or leave earlier.\n*Check out*: the person leaves now, any day. The last day becomes today and the housekeeping is told to clean.',
        'Relawan dan tamu tanpa pemesanan', 'Orang yang tidak ada di Beds24 (pusat relawan…), sampai hari terakhirnya.\n*Change last day*: menginap lebih lama atau pergi lebih awal.\n*Check out*: orang itu pergi sekarang, hari apa pun. Hari terakhir menjadi hari ini dan housekeeping diberi tahu untuk membersihkan.', ALWAYS],
      [h3('Arriving today'), 'Arriving today', 'The bookings arriving today in Beds24, always open at the top.\nA booking of an earlier day with somebody still to check in is under *Arrived before today*; tomorrow’s under *Arriving tomorrow*.\n*No-show* = marked as not arrived in Beds24.',
        'Datang hari ini', 'Pemesanan yang datang hari ini di Beds24, selalu terbuka di atas.\nPemesanan hari sebelumnya yang masih ada orang belum check-in ada di *Arrived before today*; yang besok di *Arriving tomorrow*.\n*No-show* = ditandai tidak datang di Beds24.', ALWAYS],
      ['#ciOpenAll', 'Lists folded', 'Only *Arriving today* (left) and *Leaving today* (right) are open. Every other list is a tile with its title, how many lines it has, and an orange note when something waits today. Tap a title (the small arrow ▸) to open it.\n*Open all the lists* keeps them all open on this computer.',
        'Daftar dilipat', 'Hanya *Arriving today* dan *Leaving today* yang terbuka. Daftar lain hanya menampilkan judul, jumlah barisnya, dan catatan oranye kalau ada yang menunggu hari ini. Tekan judulnya (panah kecil ▸) untuk membukanya.\n*Open all the lists* membuat semuanya tetap terbuka di komputer ini.', ALWAYS],
      ['.ci .cimore > summary', 'More actions', 'One line per guest: the name, the room, and the main button (*Start check-in* or *Out*). The rare actions (*Extend*, *Change room*, *In*…) are behind *⋯*.\nWhat is done goes grey to the bottom of its column; the title says how many are left to do.',
        'Tindakan lain', 'Satu baris per tamu: nama, kamar, dan tombol utama (*Start check-in* atau *Out*). Tindakan yang jarang (*Extend*, *Change room*, *In*…) ada di balik *⋯*.\nYang sudah selesai menjadi abu-abu di bagian bawah kolomnya; judulnya menunjukkan berapa yang masih harus dikerjakan.', ALWAYS],
      [vis('[data-book]'), 'Start check-in', 'Opens the check-in of this booking. Then ask the guest to scan the desk QR code.\nSomeone checked in already? The button says *Add a person*: for a friend who arrives later.\nAnother check-in still open? The app asks if you want to close it.',
        'Start check-in', 'Membuka check-in pemesanan ini. Lalu minta tamu memindai kode QR meja.\nSudah ada yang check-in? Tombolnya *Add a person*: untuk teman yang datang belakangan.\nMasih ada check-in lain yang terbuka? Aplikasi bertanya apakah mau ditutup.', ALWAYS],
      [vis('[data-hk="in"]', '.ci .ciblk.arr .cimore > summary'), 'In', 'Behind *⋯*. *In* = the guest is here. Done by itself when you check the guest in; tap it yourself for a guest who arrived without the check-in.',
        'In', '*In* = tamu sudah di sini. Otomatis saat Anda melakukan check-in; tekan sendiri untuk tamu yang datang tanpa check-in.', ALWAYS],
      ['#ciWalk', 'Guest not in the list', 'Choose who it is:\n*Walk-in guest*: make the booking in Beds24 as usual, then the check-in here with the name.\n*Volunteer*: sleeps in the volunteer centre, not in Beds24.\n*Other guest with no Beds24 booking*: a friend, a guest in a tent…',
        'Tamu tidak ada di daftar', 'Pilih siapa:\n*Walk-in guest*: buat pemesanan di Beds24 seperti biasa, lalu check-in di sini dengan namanya.\n*Volunteer*: tidur di pusat relawan, tidak di Beds24.\n*Other guest with no Beds24 booking*: teman, tamu di tenda…'],
      ['#ciKind', 'Volunteer: what to fill', 'For a volunteer or a guest with no booking: the *name*, *where* the person sleeps (empty = Volunteer centre) and the *last day* (the day the person leaves). Then *Start check-in*, same as a guest: passport on the phone.\nThe person gets their own bill (Guest bills) and appears in In / Out for the housekeeping until the last day.',
        'Relawan: yang diisi', 'Untuk relawan atau tamu tanpa pemesanan: *nama*, *di mana* orang itu tidur (kosong = Volunteer centre) dan *hari terakhir* (hari orang itu pergi). Lalu *Start check-in*, sama seperti tamu: paspor lewat ponsel.\nOrang itu punya tagihan sendiri (Guest bills) dan muncul di In / Out untuk housekeeping sampai hari terakhir.'],
      [null, 'After the check-in', 'The guest’s phone is registered for the stay: scanning the QR codes on the tables shows the menu, and the room QR code lets the guest ask for more nights.\nThe passport photo is deleted by itself 60 days after departure, the passport number after 12 months.',
        'Setelah check-in', 'Ponsel tamu terdaftar selama menginap: memindai kode QR di meja menampilkan menu, dan kode QR kamar memungkinkan tamu meminta tambahan malam.\nFoto paspor terhapus sendiri 60 hari setelah pergi, nomor paspor setelah 12 bulan.', ALWAYS],
    ],
  },
  checkinsession: {
    en: 'Check-in in progress', id: 'Check-in berjalan',
    steps: [
      ['.ci .cihead h2', 'A check-in is open', 'The booking being checked in: name, room, dates, number of guests. It stays open until you tap *Check in* or *Cancel*, even if you change tab.',
        'Check-in terbuka', 'Pemesanan yang sedang check-in: nama, kamar, tanggal, jumlah tamu. Tetap terbuka sampai Anda tekan *Check in* atau *Cancel*, walau pindah tab.'],
      ['.ciscan', 'Each guest scans', 'Each person scans the QR code on the desk *with the phone camera app*, not from WhatsApp or Instagram (there the page may not work: the phone then says to open it in Safari or Chrome).',
        'Setiap tamu memindai', 'Setiap orang memindai kode QR di meja *dengan aplikasi kamera ponsel*, bukan dari WhatsApp atau Instagram (di sana halaman bisa tidak berfungsi: ponsel lalu meminta membukanya di Safari atau Chrome).'],
      [null, 'On the guest’s phone', '1. *Who are you?* The booking name, or *Another person in this booking* (then the person types their full name).\n2. *Passport*: take a photo with the camera, or choose one already in the photos. The number is read from the photo; the guest checks it.\n3. *WhatsApp number* with the country code (optional, used for the room cleaning).\nThe page is in 5 languages (top right).',
        'Di ponsel tamu', '1. *Who are you?* Nama pemesanan, atau *Another person in this booking* (lalu orang itu mengetik nama lengkapnya).\n2. *Passport*: foto dengan kamera, atau pilih dari galeri. Nomor dibaca dari foto; tamu memeriksanya.\n3. *Nomor WhatsApp* dengan kode negara (tidak wajib, dipakai untuk pembersihan kamar).\nHalaman tersedia dalam 5 bahasa (kanan atas).', ALWAYS],
      ['.cipeople', 'The people, live', 'One line per phone, as the guest types: name, WhatsApp, passport number and photo. *Filling in…* = not finished; *Ready* = everything is there.\nTap the photo to see it big.',
        'Orang-orang, langsung', 'Satu baris per ponsel, saat tamu mengetik: nama, WhatsApp, nomor paspor dan foto. *Filling in…* = belum selesai; *Ready* = semua lengkap.\nTekan foto untuk melihatnya besar.'],
      ['.ciphoto', 'Check the photo', 'Look at the photo: is it the person in front of you? Is the page sharp?',
        'Cek fotonya', 'Lihat fotonya: apakah orang di depan Anda? Apakah halamannya jelas?'],
      ['[data-fix]', 'Correct', 'The number read from the photo is wrong (an L read as 1, an O read as 0…)? *Correct* and type it as printed in the passport.',
        'Correct (perbaiki)', 'Nomor yang terbaca dari foto salah (L terbaca 1, O terbaca 0…)? *Correct* dan ketik seperti tercetak di paspor.'],
      ['[data-remove]', 'Remove', 'A phone that should not be in this check-in (someone else scanned, a duplicate): *Remove*. That phone cannot join again.',
        'Remove (hapus)', 'Ponsel yang seharusnya tidak ada di check-in ini (orang lain memindai, ganda): *Remove*. Ponsel itu tidak bisa bergabung lagi.'],
      ['#ciValidate', 'Check in', 'When everyone is *Ready*: *Check in*. Each person gets their own bill (Guest bills), the In is noted for the housekeeping and the guest’s phone shows “You are checked in!”.\nSomeone not finished? The app asks if you check in only the others; that person can be added later with *Add a person*.',
        'Check in', 'Kalau semua *Ready*: *Check in*. Setiap orang mendapat tagihan sendiri (Guest bills), In dicatat untuk housekeeping dan ponsel tamu menampilkan “You are checked in!”.\nAda yang belum selesai? Aplikasi bertanya apakah hanya yang lain yang di-check-in; orang itu bisa ditambahkan nanti dengan *Add a person*.'],
      ['#ciCancel', 'Cancel', 'Stops this check-in: nothing is recorded and the photos already sent are deleted.',
        'Cancel (batal)', 'Menghentikan check-in ini: tidak ada yang dicatat dan foto yang sudah terkirim dihapus.'],
    ],
  },
  shift: {
    en: 'This shift', id: 'Shift ini',
    steps: [
      [null, 'This shift', 'Everything recorded in this shift, and where to fix a mistake.', 'Shift ini', 'Semua yang dicatat di shift ini, dan tempat memperbaiki kesalahan.'],
      ['.split', 'Totals', 'Sales and money paid out, by way of payment.', 'Total', 'Penjualan dan uang keluar, per cara pembayaran.'],
      ['.shiftfilter', 'Filter', 'Show only the lines paid in cash, by card…', 'Filter', 'Tampilkan hanya baris yang dibayar cash, kartu…'],
      [() => document.querySelector('[data-edit], [data-del]')?.closest('li') || null, 'Fix a line', '*Edit*, *Delete* or *Refund* a line you recorded yourself, while your shift is open. A bill payment you recorded: *Edit* changes how it was paid (card, cash…). A manager can fix any line.',
        'Perbaiki baris', '*Edit*, *Delete* atau *Refund* baris yang Anda catat sendiri, selama shift Anda masih buka. Pembayaran tagihan yang Anda catat: *Edit* mengubah cara bayarnya (kartu, tunai…). Manajer bisa memperbaiki semua baris.'],
    ],
  },
  close: {
    en: 'Shift', id: 'Shift',
    steps: [
      [null, 'End of your shift', 'Count the cash box and close your shift. Needs Internet: without it, keep working and close when it is back.',
        'Akhir shift Anda', 'Hitung kotak kas dan tutup shift Anda. Perlu internet: kalau tidak ada, tetap bekerja dan tutup saat internet kembali.'],
      ['#closeForm .phwarn', 'Before closing', 'Warnings to read first (evening check not done, phantom cash of this shift…).',
        'Sebelum menutup', 'Peringatan yang harus dibaca dulu (cek malam belum dilakukan, phantom cash shift ini…).'],
      ['#cash', 'Cash counted', 'All the cash really in the box, *before* taking anything out.', 'Uang dihitung', 'Semua uang yang benar-benar ada di kotak, *sebelum* mengambil apa pun.'],
      ['#cashout', 'Cash taken out', 'Money you remove from the box and hand over. Empty if none.', 'Uang diambil', 'Uang yang Anda ambil dari kotak dan serahkan. Kosongkan jika tidak ada.'],
      ['#comment', 'Comment', 'A difference? Say why.', 'Komentar', 'Ada selisih? Tulis alasannya.'],
      ['#closeForm button.primary', 'Review and close', 'Shows the difference, then *Close shift* to confirm. Nothing is closed before that.',
        'Review and close', 'Menampilkan selisih, lalu *Close shift* untuk konfirmasi. Belum ada yang ditutup sebelum itu.'],
    ],
  },
  closing: {
    en: 'Close shift', id: 'Tutup shift',
    steps: [
      ['.confirm .figures', 'Check the numbers', 'Counted, taken out, and the difference with what should be in the box.',
        'Cek angkanya', 'Dihitung, diambil, dan selisih dengan yang seharusnya ada di kotak.'],
      ['#confirmClose', 'Close shift', 'Closes the shift for good.', 'Close shift', 'Menutup shift secara permanen.'],
      ['#cancelClose', 'Change the numbers', 'Back to the form to correct.', 'Ubah angka', 'Kembali ke formulir untuk memperbaiki.'],
    ],
  },
};

const END = ['#who [data-help]', 'Done', 'Press *?* on any screen for its own guide.', 'Selesai', 'Tekan *?* di layar mana pun untuk panduannya.'];

// owner 15/12: one tab "Shift" = the lines of the shift, the card settlement, the bar cash-out, then the close.
SCREENS.close.steps = [
  [null, 'Shift', 'One screen for your shift: the lines you recorded (to fix a mistake), the *card settlement*, the *bar cash-out*, and at the bottom the close.',
    'Shift', 'Satu layar untuk shift Anda: baris yang Anda catat (untuk memperbaiki salah), *settlement kartu*, *bar cash-out*, dan di bawah penutupan shift.', ALWAYS],
  ...SCREENS.shift.steps.slice(1),
  ...SCREENS.card.steps,
  ['.spbar summary', 'Bar cash-out', 'Cash taken out of the bar cash: open this line, type the amount. It is written in the bar POS too.',
    'Bar cash-out', 'Uang yang diambil dari kas bar: buka baris ini, ketik jumlahnya. Tercatat juga di POS bar.'],
  ['#cardFirst', 'Card settlement first', 'Card payments not settled yet: the shift cannot close. Settle the terminal and send the settlement above first.',
    'Settlement kartu dulu', 'Ada pembayaran kartu yang belum di-settle: shift tidak bisa ditutup. Settle mesin kartu dan kirim settlement di atas dulu.'],
  ...SCREENS.close.steps.slice(1),
];

export const deskScreenName = (key, lang) => (SCREENS[key] || SCREENS.sell)[lang === 'id' ? 'id' : 'en'];

export function startDeskTour(key, lang, onEnd) {
  const s = SCREENS[key] || SCREENS.sell;
  const id = lang === 'id';
  // The Check-in lists are folded (owner 15/12): the guide opens them to point inside, and folds them again at the end.
  const folded = [...document.querySelectorAll('.ci details.cifold:not([open])')];
  folded.forEach(d => { d.open = true; });
  const end = onEnd;
  onEnd = () => { folded.forEach(d => { if (d.isConnected) d.open = false; else { const k = document.querySelector(`.ci details.cifold[data-fold="${d.dataset.fold}"]`); if (k) k.open = false; } }); if (end) end(); };
  // Nothing to point at (no damage today, no commission line…): that step is left out.
  const steps = [...s.steps, END].filter(([el, , , , , o]) => !el || onScreen(el) || (o && o.always))
    .map(([el, te, xe, ti, xi]) => ({ el: el && onScreen(el) ? el : undefined, title: id ? ti : te, text: id ? xi : xe }));
  startTour(steps, {
    labels: id ? { next: 'Lanjut ›', back: '‹ Kembali', done: 'Selesai', close: 'Tutup', of: 'dari' } : { next: 'Next ›', back: '‹ Back', done: 'Finish', close: 'Close', of: 'of' },
    onEnd,
  });
}

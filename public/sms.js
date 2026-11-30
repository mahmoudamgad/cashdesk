// Generic parser for Egyptian wallet SMS text (Vodafone Cash, Orange Cash, Etisalat Cash, WE Pay, InstaPay, Fawry ...).
// A web app can't read the phone's inbox, so the user pastes or shares the message here.
// The parser never decides alone: the UI shows what it read and the user confirms before anything is saved.
(function (root) {
  const D = '٠١٢٣٤٥٦٧٨٩', P = '۰۱۲۳۴۵۶۷۸۹';
  const norm = (s) => String(s || '')
    .replace(/[٠-٩۰-۹]/g, (d) => { const i = D.indexOf(d); return i >= 0 ? i : P.indexOf(d); })
    .replace(/٫/g, '.').replace(/[٬،]/g, ',')
    .replace(/[\u064B-\u065F\u0640]/g, '')            // diacritics, tatweel
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي')
    .replace(/[\u200E\u200F\u202A-\u202E]/g, '')       // bidi marks
    .replace(/\s+/g, ' ').trim();
  const NUM = '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)';
  const CUR = '(?:egp|l\\.?\\s?e\\.?|جنيه(?:\\s*مصري)?|جنيها|ج\\.?\\s?م\\.?|جم|ج(?![ء-ي]))';
  const toN = (s) => parseFloat(String(s).replace(/,/g, ''));
  const PROV = [['vodafone', /فودافون|vodafone|vf ?cash/i], ['orange', /اورنج|orange/i], ['etisalat', /اتصالات|etisalat|&e|اي اند/i], ['we', /\bwe ?pay\b|وي باي|المصريه للاتصالات|\bwe\b/i], ['instapay', /انستا ?باي|insta ?pay|ipn/i], ['fawry', /فوري|fawry/i]];
  // "to your account" style = money came in; "from your account" = money went out (checked before generic verbs)
  const IN_FIRST = /(الي|ل) ?(حسابك|محفظتك|رقمك|كارتك)|to your (wallet|account|number)|(حولت|حول|ارسل|ارسلت|بعت|بعتلك|بعت) ?(لك|ليك|اليك)|sent you|transferred you|has (sent|transferred) you/;
  const OUT_FIRST = /(من) (حسابك|محفظتك|رصيدك|كارتك)|from your (wallet|account|balance)|you (have )?(sent|paid|transferred)|you (just )?cashed out/;
  const IN = /(استلمت|استلام|استلم|استقبلت|استقبال|وصلك|وصلتك|وصل ?لك|ايداع|اضيف|اضافه|received|credited|deposited|cash[- ]?in|incoming|مبلغ وارد|وارد)/;
  const OUT = /(تحويل|حولت|ارسلت|ارسال|دفعت|دفع|خصم|سحب|شراء|sent|transferred|debited|paid|payment|purchase|cash[- ]?out|withdraw|outgoing)/;
  function parseSms(raw) {
    let t = norm(raw);
    if (!t) return { ok: false, error: 'الصق نص الرسالة الأول' };
    // phone (with +20 / 0020 / spaces / dashes); masked numbers like 010****5678 are removed but not returned
    const PH = /(?:\+?\s?20|0020)?[\s-]?(0?1[0125])[\s-]?(\d{4})[\s-]?(\d{4})(?!\d)/;
    const phoneM = t.match(PH);
    const phone = phoneM ? '0' + phoneM[1].replace(/^0/, '') + phoneM[2] + phoneM[3] : null;
    let c = t.replace(new RegExp(PH.source, 'g'), ' ').replace(/01[0125][\d*xX•.]{4,}\d{2,4}/g, ' ');
    c = c.replace(/\b\d{1,4}[\/\-.]\d{1,2}[\/\-.]\d{2,4}\b/g, ' ')                     // dates
      .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm|ص|م)?/gi, ' ')                    // times
      .replace(/(?:^|\s)(?:رقم العمليه|رقم المرجع|رقم المعامله|مرجع|المرجع|ref(?:erence)?(?: no)?|transaction(?: id| no)?|trx|tid|rrn|id|كود|رمز)(?![a-z])[^\d]{0,15}\d+/gi, ' ') // reference ids
      .replace(/\b\d{9,}\b/g, ' ');                                                     // any long digit run is an id, not money
    let balance = null, fee = null;
    const fm = c.match(new RegExp('(?:رسوم|مصاريف|مصاريفات|عموله|fees?|charges?|commission)[^\\d]{0,18}' + NUM, 'i'));
    if (fm) { fee = toN(fm[1]); c = c.replace(fm[0], ' '); }
    const bm = c.match(new RegExp('(?:رصيد(?:ك)?(?: الحالي| المتاح| الجديد| بعد العمليه)?|الرصيد|balance|bal\\.?|available)[^\\d]{0,25}' + NUM, 'i'));
    if (bm) { balance = toN(bm[1]); c = c.replace(bm[0], ' '); }
    const lim = c.match(new RegExp('(?:الحد|limit)[^\\d]{0,25}' + NUM, 'i')); if (lim) c = c.replace(lim[0], ' ');
    let am = c.match(new RegExp('(?:مبلغ|بمبلغ|قيمه|قيمة|amount)[^\\d]{0,12}' + NUM, 'i'))
      || c.match(new RegExp(CUR + '\\s*' + NUM, 'i'))
      || c.match(new RegExp(NUM + '\\s*' + CUR, 'i'));
    let strong = !!am;
    if (!am) am = c.match(new RegExp(NUM));
    const amount = am ? toN(am[1]) : null;
    if (!amount || !(amount > 0) || amount > 1e9) return { ok: false, error: 'مقدرتش ألاقي المبلغ في الرسالة' };
    let direction = null;
    if (IN_FIRST.test(t)) direction = 'in';
    else if (OUT_FIRST.test(t)) direction = 'out';
    else {
      const i = t.search(IN), o = t.search(OUT);
      if (i >= 0 && (o < 0 || i < o)) direction = 'in'; else if (o >= 0) direction = 'out';
    }
    const provider = (PROV.find(([, re]) => re.test(t)) || [null])[0];
    return { ok: true, amount, phone, balance, fee, provider, direction, type: direction === 'out' ? 'deposit' : 'withdraw', sure: !!direction && strong };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { parseSms, norm }; else root.parseSms = parseSms;
})(typeof self !== 'undefined' ? self : this);

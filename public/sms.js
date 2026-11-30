// Generic parser for wallet SMS text (Vodafone Cash, Orange, Etisalat, WE Pay, InstaPay ...).
// A web app can't read the phone's inbox, so the user pastes or shares the message here.
(function (root) {
  const AR = '٠١٢٣٤٥٦٧٨٩', FA = '۰۱۲۳۴۵۶۷۸۹';
  const norm = (s) => String(s || '').replace(/[٠-٩۰-۹]/g, (d) => { const i = AR.indexOf(d); return i >= 0 ? i : FA.indexOf(d); }).replace(/٫/g, '.').replace(/٬/g, ',');
  const IN = /(استلام|استلم|استقبال|استقبل|وصلك|وصلتك|وصلت|تم\s*(ال)?ايداع|تم\s*(ال)?إيداع|أضيف|اضيف|اضافة|إضافة|received|credited|deposited to your)/i;
  const OUT = /(تم\s*تحويل|حولت|حوّلت|أرسلت|ارسلت|تم\s*ارسال|تم\s*إرسال|دفعت|تم\s*دفع|خصم|سحب|sent|transferred|debited|paid)/i;
  const NUM = '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)';
  const toN = (s) => parseFloat(String(s).replace(/,/g, ''));
  function parseSms(raw) {
    const t = norm(raw).replace(/\s+/g, ' ').trim();
    if (!t) return { ok: false, error: 'الصق نص الرسالة الأول' };
    const phoneM = t.match(/(?:\+?20|0020)?(01[0125]\d{8})/) || t.match(/(?:\+?20)(1[0125]\d{8})/);
    const phone = phoneM ? (phoneM[1].startsWith('0') ? phoneM[1] : '0' + phoneM[1]) : null;
    // remove phone numbers so they are not read as amounts
    const clean = t.replace(/(?:\+?20|0020)?01[0125]\d{8}/g, ' ');
    let balance = null;
    const bm = clean.match(new RegExp('(?:رصيد[^\\d]{0,25}|balance[^\\d]{0,15})' + NUM, 'i'));
    if (bm) balance = toN(bm[1]);
    const noBal = bm ? clean.replace(bm[0], ' ') : clean;
    let am = noBal.match(new RegExp('(?:مبلغ|بمبلغ|قيمة|amount|egp|ج\\.?م|جنيه)[^\\d]{0,12}' + NUM, 'i'))
      || noBal.match(new RegExp(NUM + '\\s*(?:جنيه|ج\\.?م|egp|le\\b)', 'i')) || noBal.match(new RegExp(NUM));
    const amount = am ? toN(am[1]) : null;
    const inIdx = t.search(IN), outIdx = t.search(OUT);
    let direction = null;
    if (inIdx >= 0 && (outIdx < 0 || inIdx < outIdx)) direction = 'in';
    else if (outIdx >= 0) direction = 'out';
    if (!amount) return { ok: false, error: 'مقدرتش ألاقي المبلغ في الرسالة' };
    // customer sends money to our wallet -> "withdraw" (we hand out cash); we send from wallet -> "deposit"
    return { ok: true, amount, phone, balance, direction, type: direction === 'out' ? 'deposit' : 'withdraw', sure: !!direction };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { parseSms }; else root.parseSms = parseSms;
})(typeof self !== 'undefined' ? self : this);

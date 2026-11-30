// SMS parser fixtures. IMPORTANT: every message below was WRITTEN BY US to resemble common Egyptian wallet SMS styles.
// They are NOT real captured messages and the real wording from Vodafone/Orange/Etisalat/WE/InstaPay can differ.
// The UI always shows the parsed result and asks the user to confirm. Add real samples here as they are collected.
const assert = require('assert'); const { parseSms } = require('./public/sms.js');
// [text, amount, direction, phone, balance]
const F = [
  // Vodafone Cash style (Arabic)
  ['تم استلام مبلغ 1,500.00 جنيه من 01012345678 بنجاح. رصيدك الحالي 4,200.50 جنيه', 1500, 'in', '01012345678', 4200.5],
  ['تم تحويل مبلغ ٢٥٠٫٥٠ جنيه الى 01123456789. رصيدك الحالي ١٢٠٠ جنيه', 250.5, 'out', '01123456789', 1200],
  ['تم ايداع 300 جنيه في محفظتك من رقم 01098765432 رقم العملية 1234567890123. رصيدك الان 1,300.00 جنيه', 300, 'in', '01098765432', 1300],
  ['تم خصم 100.00 جنيه من رصيدك لتحويل الي 01155554444 رسوم الخدمة 1.00 جنيه. رصيدك 899.00 جنيه', 100, 'out', '01155554444', 899],
  ['لقد استلمت مبلغ 2000 جنيه من رقم 01012341234 بتاريخ 12/05/2026 الساعة 14:30. رصيدك الحالي 5000 جنيه', 2000, 'in', '01012341234', 5000],
  ['فودافون كاش: تم سحب مبلغ 500 جنيه من محفظتك. الرصيد المتاح 1,250.75 جنيه', 500, 'out', null, 1250.75],
  ['حولت لك 750 جنيه محفظة فودافون كاش من 01022223333. رصيدك 2750', 750, 'in', '01022223333', 2750],
  ['تم تحويل مبلغ 1,000 جنيه من محفظتك الى 010 1234 5678 رصيدك الحالي 300 جنيه', 1000, 'out', '01012345678', 300],
  ['تم استلام 450 ج.م من +201012345678. رصيدك 950 ج.م', 450, 'in', '01012345678', 950],
  // Orange Cash
  ['أورنج كاش: تم استلام 600 جنيه من 01278945612. رصيدك الحالي 1,800.00 جنيه', 600, 'in', '01278945612', 1800],
  ['اورنج كاش تم تحويل 120.5 جنيه الى 01201112223 بنجاح الرسوم 2 جنيه الرصيد الحالي 77.5 جنيه', 120.5, 'out', '01201112223', 77.5],
  ['You have received EGP 300.00 from 01234567890. Your balance is EGP 900.00', 300, 'in', '01234567890', 900],
  // Etisalat Cash / &e
  ['اتصالات كاش: تم ايداع 1,200 جنيه في حسابك. رصيدك الحالي 3,450.25 جنيه', 1200, 'in', null, 3450.25],
  ['اتصالات كاش: تم تحويل 400 جنيه الى 01112223334. الرصيد المتبقي 1,000 جنيه', 400, 'out', '01112223334', 1000],
  ['You have sent EGP 75 to +201512345678. Balance: 100.25 EGP', 75, 'out', '01512345678', 100.25],
  ['&e Cash: You received 2,500 EGP from 01123450000 Ref 884412556677. Balance 6,000 EGP', 2500, 'in', '01123450000', 6000],
  // WE Pay
  ['WE Pay: تم استلام مبلغ 900 جنيه مصري من 01543216789. رصيدك الحالي 1,100 جنيه', 900, 'in', '01543216789', 1100],
  ['WE Pay: تم دفع 85.5 جنيه بنجاح. رصيدك الحالي 414.5 جنيه', 85.5, 'out', null, 414.5],
  ['We Pay: You have paid EGP 220.00 to merchant. Available balance EGP 780.00', 220, 'out', null, 780],
  // InstaPay
  ['InstaPay: تم استلام مبلغ 3,000.00 جنيه من ahmed@instapay عبر انستاباي. رقم المرجع 556677889900', 3000, 'in', null, null],
  ['انستاباي: تم تحويل مبلغ 1,250 جنيه الي حسابك من محمد علي. رقم العملية 889900112233', 1250, 'in', null, null],
  ['InstaPay: You sent EGP 2,000.00 to sara@instapay successfully. Transaction ID 7788990011', 2000, 'out', null, null],
  ['انستاباي: تم تحويل 800 جنيه من حسابك الى 01099887766', 800, 'out', '01099887766', null],
  // Arabic-Indic digits, commas, odd spacing/diacritics/alef forms
  ['تم استلام مبلغ ١٬٥٠٠٫٥٠ جنيه من ٠١٠١٢٣٤٥٦٧٨. رصيدك الحالي ٤٬٢٠٠ جنيه', 1500.5, 'in', '01012345678', 4200],
  ['تَمَّ إيداع ٣٠٠ جنيه في محفظتك. رصيدك ٦٠٠ جنيه', 300, 'in', null, 600],
  ['تم استلام   مبلغ  50  جنيه   من 01011112222', 50, 'in', '01011112222', null],
  ['تم استلام مبلغ 12,345,678.90 جنيه', 12345678.9, 'in', null, null],
  // fee and balance must not be read as the amount; dates/times/ids must not be read as amount
  ['تم تحويل 1000 جنيه. رسوم 10 جنيه. رصيدك 500 جنيه', 1000, 'out', null, 500],
  ['Ref 123456 EGP 50 sent to 01012345678 on 01/02/2026 10:15 PM balance 20', 50, 'out', '01012345678', 20],
  ['استلمت 250 جنيه. رقم العملية 998877665544. الحد اليومي 60000 جنيه. رصيدك 1250 جنيه', 250, 'in', null, 1250],
  ['EGP 1,000 credited to your wallet. Bal EGP 2,000', 1000, 'in', null, 2000],
  ['تم تحويل مبلغ 90 ج الى 010****5678', 90, 'out', null, null],
];
for (const [t, amount, dir, phone, bal] of F) {
  const r = parseSms(t);
  assert.equal(r.ok, true, 'not ok: ' + t);
  assert.equal(r.amount, amount, 'amount: ' + t + ' got ' + r.amount);
  assert.equal(r.direction, dir, 'direction: ' + t + ' got ' + r.direction);
  assert.equal(r.phone, phone, 'phone: ' + t + ' got ' + r.phone);
  assert.equal(r.balance, bal, 'balance: ' + t + ' got ' + r.balance);
}
// provider + fee extraction
assert.equal(parseSms('فودافون كاش: تم استلام 100 جنيه').provider, 'vodafone');
assert.equal(parseSms('اورنج كاش تم تحويل 120.5 جنيه الرسوم 2 جنيه').fee, 2);
assert.equal(parseSms('InstaPay: received EGP 10').provider, 'instapay');
// type mapping: money in to our wallet = customer withdraws cash from us
assert.equal(parseSms('تم استلام 100 جنيه').type, 'withdraw'); assert.equal(parseSms('تم تحويل 100 جنيه الى 01012345678').type, 'deposit');
// unclear direction is flagged, never guessed
let u = parseSms('رسالة من الشركة 100 جنيه'); assert.equal(u.ok, true); assert.equal(u.sure, false);
// garbage and hostile input never throws or returns an absurd number
for (const bad of ['hello', '', '   ', 'تم استلام', '0'.repeat(5000), 'تم استلام مبلغ ' + '9'.repeat(40) + ' جنيه', '<script>alert(1)</script>', null, undefined]) { const r = parseSms(bad); assert.equal(r.ok === true ? r.amount <= 1e9 : true, true); }
const t0 = Date.now(); parseSms('تم استلام مبلغ ' + '1,'.repeat(20000)); assert(Date.now() - t0 < 500, 'regex too slow');
console.log('SMS OK', F.length, 'fixtures (synthetic, written by us)');

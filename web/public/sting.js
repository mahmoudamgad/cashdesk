/* دفتر الكاش — animated logo sting, played between sections.
   Self-contained: injects its own markup and styles once, then plays on demand.
   ~560ms, CSS/SVG only, never blocks navigation, skipped for prefers-reduced-motion. */
(function () {
  'use strict';
  var CSS = `
  .sting{position:fixed;inset:0;z-index:9000;display:grid;place-items:center;pointer-events:none;
    background:radial-gradient(120% 100% at 50% 0%,#12a37a 0%,#0b6b4f 60%,#06432f 100%);
    opacity:0;visibility:hidden;will-change:opacity,transform}
  .sting.on{visibility:visible;animation:sting-panel 560ms cubic-bezier(.22,.61,.36,1) forwards}
  .sting .st-lockup{display:flex;align-items:center;gap:min(4vw,22px);direction:rtl}
  .sting .st-tile{width:min(19vw,120px);height:min(19vw,120px);flex:none;transform-origin:50% 50%;
    transform:scale(.62) rotate(-7deg);opacity:0}
  .sting.on .st-tile{animation:sting-mark 560ms cubic-bezier(.2,.8,.25,1) forwards}
  .sting .st-word{font-family:Tajawal,system-ui,Tahoma,sans-serif;font-weight:800;color:#fff;
    font-size:min(9.4vw,62px);line-height:1;letter-spacing:-.5px;white-space:nowrap;
    opacity:0;transform:translateX(26px)}
  .sting .st-word span{color:#a9e6cf}
  .sting.on .st-word{animation:sting-word 560ms cubic-bezier(.2,.8,.25,1) forwards}
  .sting .st-line{stroke-dasharray:34;stroke-dashoffset:34}
  .sting.on .st-line{animation:sting-line 560ms ease-out forwards}
  .sting.on .st-line.l2{animation-delay:45ms}
  .sting.on .st-line.l3{animation-delay:90ms}
  .sting .st-check{stroke-dasharray:30;stroke-dashoffset:30}
  .sting.on .st-check{animation:sting-line 560ms ease-out forwards;animation-delay:140ms}
  .sting .st-shine{opacity:0}
  .sting.on .st-shine{animation:sting-shine 560ms ease-out forwards}
  @keyframes sting-panel{
    0%{opacity:0;transform:scale(1.03)}
    16%{opacity:1;transform:scale(1)}
    80%{opacity:1;transform:scale(1)}
    100%{opacity:0;transform:scale(1.015)}
  }
  @keyframes sting-mark{
    0%{opacity:0;transform:scale(.62) rotate(-7deg)}
    26%{opacity:1;transform:scale(1.07) rotate(1.5deg)}
    48%{transform:scale(1) rotate(0)}
    100%{opacity:1;transform:scale(1)}
  }
  @keyframes sting-line{to{stroke-dashoffset:0}}
  @keyframes sting-shine{
    0%,32%{opacity:0;transform:translateX(-10px) skewX(-18deg)}
    46%{opacity:.9}
    78%,100%{opacity:0;transform:translateX(120px) skewX(-18deg)}
  }
  @keyframes sting-word{
    0%{opacity:0;transform:translateX(26px)}
    42%{opacity:1;transform:translateX(0)}
    100%{opacity:1;transform:translateX(0)}
  }
  @media (prefers-reduced-motion: reduce){ .sting{display:none !important} }
  @media (max-width:420px){ .sting .st-word{font-size:30px} .sting .st-tile{width:66px;height:66px} }
  `;
  var TILE = '<svg class="st-tile" viewBox="0 0 84 84" aria-hidden="true">' +
    '<rect x="1" y="1" width="82" height="82" rx="25" fill="#ffffff"/>' +
    '<g fill="none" stroke="#0b6b4f" stroke-width="5" stroke-linecap="round">' +
    '<path class="st-line l1" d="M21 30h34"/>' +
    '<path class="st-line l2" d="M21 44h34"/>' +
    '<path class="st-line l3" d="M21 58h18"/>' +
    '<path class="st-check" d="M48 58l6 6 12-15"/>' +
    '</g>' +
    '<rect class="st-shine" x="-6" y="1" width="22" height="82" fill="#0b6b4f" opacity=".08"/>' +
    '</svg>';

  var el = null, timer = null;

  function build() {
    if (el) return el;
    var style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    el = document.createElement('div');
    el.className = 'sting';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<div class="st-lockup">' + TILE + '<div class="st-word">دفتر <span>الكاش</span></div></div>';
    document.body.appendChild(el);
    return el;
  }

  function play() {
    try {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      var node = build();
      node.classList.remove('on');
      void node.offsetWidth; // restart the animation even on a fast second call
      node.classList.add('on');
      clearTimeout(timer);
      timer = setTimeout(function () { node.classList.remove('on'); }, 600);
    } catch (e) { /* a transition is never worth breaking navigation */ }
  }

  function preload() { try { build(); } catch (e) {} }

  window.Sting = { play: play, preload: preload };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', preload);
  else preload();
})();

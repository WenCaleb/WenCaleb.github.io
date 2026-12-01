/*
 * WenCaleb 全站光标增强（增强型）—— 系统光标保留，另跟手一个小圆点；
 * 带 [data-magnet] 的元素加磁吸：光标进入 110px 半径即被牵引，离开后弹性摆动归位。
 *
 * 只在精确指针（鼠标）上启用；触屏设备与 prefers-reduced-motion 用户直接跳过
 * （圆点 DOM 保留，CSS 里 .cur-dot 默认 opacity 0，只有 html.fine 才显示）。
 *
 * 圆点优先走 GSAP ticker；磁吸独立走 rAF（GSAP 与否行为一致）。
 */
(function () {
  'use strict';
  if (window.matchMedia('(pointer: coarse)').matches) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var dot = document.querySelector('.cur-dot');
  if (!dot) return;
  document.documentElement.classList.add('fine');
  var hasGsap = !!(window.gsap && window.gsap.to);

  /* —— 跟手圆点：lerp 缓动，不瞬移 —— */
  var tx = window.innerWidth / 2, ty = window.innerHeight / 2;
  var x = tx, y = ty;
  window.addEventListener('pointermove', function (e) {
    tx = e.clientX; ty = e.clientY;
  }, { passive: true });
  function moveDot() {
    x += (tx - x) * 0.22;
    y += (ty - y) * 0.22;
    dot.style.transform = 'translate(' + (x - 5) + 'px,' + (y - 5) + 'px)';
  }
  if (hasGsap) {
    /* 统一挂在 gsap.ticker 上，全站少一条独立的 rAF 动画源 */
    window.gsap.ticker.add(moveDot);
  } else {
    (function loop() {
      moveDot();
      requestAnimationFrame(loop);
    })();
  }

  /* —— 可交互元素上：圆点放大成环（mouseover 幂等，子元素边界抖动无碍） —— */
  document.addEventListener('mouseover', function (e) {
    var t = e.target;
    var hit = t.closest && t.closest('a, button, input');
    dot.classList.toggle('is-hover', !!hit);
  });

  /* —— 磁吸：Motion Prompt #084 参数 ——
     110px 吸引半径；范围内目标 = (光标 − 按钮中心) × 0.35，每帧靠近 18%；
     离开范围后用 elastic.out(1, 0.3) 在 1.1s 内带回轻微摆动地归位。
     中心用「已变换矩形 − 当前偏移」还原，避免按钮追着自己的中心跑。 */
  var MAG_RADIUS = 110, MAG_PULL = 0.35, MAG_FOLLOW = 0.18, MAG_BACK = 1100;
  function elasticOut(x) {
    return Math.pow(2, -10 * x) * Math.sin((x - 0.075) * 2 * Math.PI / 0.3) + 1;
  }
  document.querySelectorAll('[data-magnet]').forEach(function (btn) {
    var px = null, py = null;
    var curX = 0, curY = 0;
    var startX = 0, startY = 0, backAt = 0, returning = false;
    var running = false;

    function tick(now) {
      var r = btn.getBoundingClientRect();
      var cx = r.left + r.width / 2 - curX;
      var cy = r.top + r.height / 2 - curY;
      var inside = px !== null && Math.hypot(px - cx, py - cy) < MAG_RADIUS;

      if (inside) {
        returning = false;
        var tx = (px - cx) * MAG_PULL;
        var ty = (py - cy) * MAG_PULL;
        /* 纵向收窄，避免按钮上移时压到上方的说明文字 */
        ty = Math.max(-16, Math.min(16, ty));
        /* 回弹的弹性摆动会越过原位到反方向；重新进入时若目标方向相反，
           先把该轴归零再追，否则从下方靠近会看到按钮先向上弹一下 */
        if (curX * tx < 0) curX = 0;
        if (curY * ty < 0) curY = 0;
        curX += (tx - curX) * MAG_FOLLOW;
        curY += (ty - curY) * MAG_FOLLOW;
        btn.style.transform = 'translate(' + curX.toFixed(2) + 'px,' + curY.toFixed(2) + 'px)';
      } else if (returning) {
        var t = Math.min(1, (now - backAt) / MAG_BACK);
        var e = 1 - elasticOut(t);
        curX = startX * e;
        curY = startY * e;
        btn.style.transform = 'translate(' + curX.toFixed(2) + 'px,' + curY.toFixed(2) + 'px)';
        if (t === 1) {
          curX = 0; curY = 0; returning = false;
          btn.style.transform = '';
          running = false;
          return;
        }
      } else if (curX || curY) {
        startX = curX; startY = curY; backAt = now; returning = true;
      } else {
        running = false;
        return;
      }
      if (running) requestAnimationFrame(tick);
    }
    function start() { if (!running) { running = true; requestAnimationFrame(tick); } }

    window.addEventListener('pointermove', function (e) {
      px = e.clientX; py = e.clientY;
      start();
    }, { passive: true });
    window.addEventListener('blur', function () { px = null; py = null; start(); });
  });
})();

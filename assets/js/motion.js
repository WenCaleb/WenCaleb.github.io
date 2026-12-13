/*
 * WenCaleb 全站动效 —— GSAP + ScrollTrigger（本地自托管，与页面逻辑分离）
 *
 * 页面侧只做标记，本脚本统一认领：
 *   .reveal                  → 淡入上移（intro 范围内的进开场时间轴，其余走 ScrollTrigger）
 *   .line-mask > .line       → 整行遮罩揭开（英文大标题）
 *   [data-motion="chars"]    → 逐字遮罩进场（hero 名字 / 页面大标题）
 *   .img-reveal              → 图片揭幕（clip-path 自下而上 + 内图 scale 归位）
 *   [data-parallax]          → 轻微视差（仅桌面；被 data-band-pin 接管的除外）
 *   .preloader               → 首页全屏开场（桌面 ~1.5s；移动端直接跳过）
 *   .marquee-track.motion    → GSAP 驱动跑马灯（xPercent 线性循环；CSS 循环同时关闭，
 *                              无 ST 时把 .motion 撤掉、退回 CSS keyframes）
 *   [data-scramble]          → 顶部小 WenCaleb 解码：加载播一次，桌面 hover 可重播
 *   [data-band-pin]          → 已移除（pin 在 70vh 的横幅上会留白，改由 data-parallax 承担）
 *   [data-links-pin]         → 已移除（pin 在 1042px 高的区块上会切掉末行，改由进视口揭幕承担）
 *   #clock[data-clock-flip]  → 时钟数字跳动时轻微 y 翻转
 *
 * 滚动引擎：Lenis（assets/vendor/lenis.min.js）。缺失或初始化失败时静默跳过，
 *   退回浏览器原生滚动。
 *
 * 降级保证（三层）：
 *   1. 无 JS / prefers-reduced-motion：html 上没有 .motion 类，CSS 默认全部可见，
 *      预载层永不显示，自动轮播不启动，跑马灯走 CSS keyframes；
 *   2. GSAP 加载失败 / 本脚本报错：加 .motion-off，CSS 强制全部可见并移除预载层，
 *      跑马灯 CSS 循环经 .motion-off .marquee-track.motion 恢复；
 *   3. 本脚本压根没启动（极端情况）：各页底部兜底定时器在 load 后加 .motion-off。
 *
 * 可选插件：ScrollTrigger（缺失时全部滚动效果直接显示，跑马灯 / scramble / pin 退回静态）。
 * 逐字遮罩为手写 splitChars，不依赖 SplitText 插件；窄屏中文标题换行由
 *   CSS 手动断行处理（见各页 .line-mask 结构），本脚本按整行补间。
 */
window.__motionStarted = true;
(function () {
  'use strict';

  var root = document.documentElement;
  var heroRescramble = null; /* hero 名字低频重解码的 interval（mm 重入 / bail 时清理） */

  /* —— 降级出口：显示一切、撤掉遮挡 —— */
  function bail() {
    root.classList.add('motion-off');
    if (heroRescramble) clearInterval(heroRescramble);
    var pre = document.querySelector('.preloader');
    if (pre && pre.parentNode) pre.parentNode.removeChild(pre);
  }

  /* reduce 用户：html 上本就没有 .motion（页头内联脚本控制），直接退出 */
  if (!root.classList.contains('motion')) return;
  if (!window.gsap) { bail(); return; }

  try {
    var hasST = !!window.ScrollTrigger;
    if (hasST) gsap.registerPlugin(ScrollTrigger);
    pageTransitionFx();

    /* ================================================================
       第零部分：Lenis 平滑滚动（可选增强）
       - 脚本缺失 / 初始化报错 → 静默跳过，退回原生滚动，绝不影响内容
       - 与 ScrollTrigger 打通：Lenis 负责驱动滚动，ST 只同步位置
       ================================================================ */
    var lenis = null;
    if (typeof window.Lenis === 'function') {
      try {
        lenis = new window.Lenis({
          duration: 1.1,
          smoothWheel: true,
          wheelMultiplier: 1,
          touchMultiplier: 1.6
        });
        if (hasST) lenis.on('scroll', ScrollTrigger.update);
        gsap.ticker.add(function (time) { lenis.raf(time * 1000); });
        gsap.ticker.lagSmoothing(0);
        window.__lenis = lenis; /* 供页内脚本（如复习弹窗）暂停 / 恢复滚动 */

        /* 站内锚点交给 Lenis 平滑滚动；.skip 跳转链接保持原生行为（可访问性） */
        document.addEventListener('click', function (e) {
          var a = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null;
          if (!a || a.classList.contains('skip')) return;
          var hash = a.getAttribute('href');
          if (!hash || hash === '#') return;
          var target = document.querySelector(hash);
          if (!target) return;
          e.preventDefault();
          lenis.scrollTo(target, { duration: 1.1 });
        });
      } catch (err) {
        lenis = null;
      }
    }

    var EASE = 'power4.out';
    var INTRO_SCOPE = '.hero, .page-head, .read-head';

    /*
     * 逐字/整行遮罩进场的统一参数。
     * 关键点：CSS 里 .char/.line 初始是 translateY(115%)，GSAP 会把它解析成 y(px)，
     * 如果只补间 yPercent，CSS 的 px 位移会残留。所以 from/to 里显式带上 y:0。
     */
    var CHARS_FROM = { yPercent: 115, y: 0 };
    var CHARS_TO = { yPercent: 0, y: 0 };

    /* —— 把文本拆成逐字遮罩结构，返回字符 span 数组（幂等） ——
       已拆过时必须把现有 span 交回去，不能返回空数组：
       gsap.matchMedia 在断点切换（桌面↔手机、手机转屏）时会 revert 上一轮补间，
       连内联 transform 一起撤掉，CSS 的 .motion .char { translateY(115%) } 随即重新生效。
       此时若没人负责复位，标题就永久藏在 .char-wrap 的 overflow 里 —— 整块大标题消失。 */
    function splitChars(el) {
      if (!el) return [];
      if (el.dataset.charDone) return Array.prototype.slice.call(el.querySelectorAll('.char'));
      var text = el.textContent;
      el.dataset.charDone = '1';
      el.setAttribute('aria-label', text);
      var frag = document.createDocumentFragment();
      var list = [];
      Array.prototype.forEach.call(text, function (ch) {
        var wrap = document.createElement('span');
        wrap.className = 'char-wrap';
        wrap.setAttribute('aria-hidden', 'true');
        var c = document.createElement('span');
        c.className = 'char';
        c.textContent = (ch === ' ') ? '\u00A0' : ch;
        wrap.appendChild(c);
        frag.appendChild(wrap);
        list.push(c);
      });
      el.textContent = '';
      el.appendChild(frag);
      return list;
    }

    /* —— 首页图片轮播：开场结束后才启动（由时间轴 call，而非 setTimeout） ——
       计时器全局只许有一个：intro() 会在断点切换时被 matchMedia 重跑，
       多出来的第二、第三个 interval 各有各的 idx，会把 is-active 加到错的图上，
       表现就是「改一下窗口宽度，轮播开始乱跳」。 */
    var carouselTimer = null;
    function startCarousel() {
      var imgs = Array.prototype.slice.call(document.querySelectorAll('.hero-img'));
      if (imgs.length < 2 || carouselTimer) return;
      var idx = 0;
      for (var i = 0; i < imgs.length; i++) {
        if (imgs[i].classList.contains('is-active')) { idx = i; break; }
      }
      carouselTimer = setInterval(function () {
        if (document.hidden) return;
        imgs[idx].classList.remove('is-active');
        idx = (idx + 1) % imgs.length;
        imgs[idx].classList.add('is-active');
      }, 5500);
    }

    /* ================================================================
       第一部分：首屏进场（首页开场 / 子页页头）
       ================================================================ */
    function intro(desk) {
      var tl = gsap.timeline({ defaults: { ease: EASE } });
      var pre = document.querySelector('.preloader');
      var hero = document.querySelector('.hero');
      var head = document.querySelector('.page-head, .read-head');
      var nav = document.querySelector('.hero-nav, .nav');
      var heroItems, headItems, nameChars, firstImg;

      if (pre && hero) {
        /* —— 首页：完整 opening animation（同一标签页会话只播一次） —— */
        var seen = false;
        try { seen = sessionStorage.getItem('wc-opening') === '1'; } catch (e) { /* 隐私模式等：当作没看过 */ }

        if (desk && !seen) {
          try { sessionStorage.setItem('wc-opening', '1'); } catch (e) { /* 忽略 */ }
          var markChars = splitChars(pre.querySelector('.preloader-mark'));
          var fill = pre.querySelector('.preloader-fill');
          if (markChars.length) {
            tl.fromTo(markChars, CHARS_FROM, { yPercent: 0, y: 0, duration: 0.55, stagger: 0.028 }, 0);
          }
          if (fill) {
            tl.fromTo(fill, { scaleX: 0 }, { scaleX: 1, duration: 0.7, ease: 'power2.inOut' }, 0.08);
          }
          /* 遮罩整体上移揭开 */
          tl.to(pre, { yPercent: -100, duration: 0.85, ease: 'power4.inOut' }, 0.9);
          tl.set(pre, { display: 'none' });
          tl.add('hero', 1.3);
        } else {
          /* 移动端跳过全屏预载层；桌面端同一会话刷新也不再播，走轻量进场 */
          pre.style.display = 'none';
          tl.add('hero', 0.05);
        }

        nameChars = splitChars(hero.querySelector('.hero-name'));
        heroItems = Array.prototype.slice.call(hero.querySelectorAll('.reveal'));
        firstImg = hero.querySelector('.hero-img.is-active');

        /* hero 图片轻微 scale 归位（不碰 opacity，避免和轮播的类切换打架） */
        if (firstImg) {
          tl.fromTo(firstImg,
            { scale: desk ? 1.06 : 1.04 },
            { scale: 1, duration: desk ? 1.5 : 0.9, ease: 'power3.out', clearProps: 'scale' },
            'hero');
        }
        /* 名字逐字遮罩进场 */
        if (nameChars.length) {
          tl.fromTo(nameChars, CHARS_FROM,
            { yPercent: 0, y: 0, duration: desk ? 0.9 : 0.7, stagger: desk ? 0.04 : 0.028 },
            'hero+=0.05');
        }
        /* 低频重解码：开场 ~2s 后开始，每 ~18s 把 hero 名字 scramble 一遍
           （gsap.com 式，克制不吵）；仅当名字在视口内才执行 */
        if (desk && nameChars.length && nameChars.length <= 24) {
          var heroNameEl = hero.querySelector('.hero-name');
          var heroText = heroNameEl ? heroNameEl.textContent : '';
          heroRescramble = setInterval(function () {
            if (document.hidden || !heroNameEl) return;
            var r = heroNameEl.getBoundingClientRect();
            if (r.bottom < 0 || r.top > window.innerHeight) return;
            scrambleChars(nameChars, heroText, 1.0);
          }, 18000);
        }
        /* 卡片、导航等依次淡入。
           注意：这里不能用 clearProps:'transform'——CSS 里 .motion .reveal 的初始态
           就是 translateY(28px)，一旦清掉内联 transform，样式表会立刻把它拉回原位，
           元素会永久停在低 28px 的地方。让内联的 translate(0,0) 留着即可。 */
        if (heroItems.length) {
          tl.to(heroItems, {
            opacity: 1, y: 0, duration: 0.8,
            stagger: desk ? 0.09 : 0.06
          }, 'hero+=0.15');
        }
        /* 开场收尾后再启动轮播计时 */
        tl.call(startCarousel, null, desk ? 'hero+=0.5' : 'hero+=0.9');

      } else if (head) {
        /* —— 子页：无预载层，页头轻量进场 —— */
        var title = head.querySelector('.page-title, .read-title');
        var titleChars = splitChars(title);
        headItems = Array.prototype.slice.call(head.querySelectorAll('.reveal'));

        tl.add('h', 0.05);
        if (nav) tl.to(nav, { opacity: 1, y: 0, duration: 0.7 }, 'h');
        if (titleChars.length) {
          tl.fromTo(titleChars, CHARS_FROM,
            { yPercent: 0, y: 0, duration: desk ? 0.95 : 0.75, stagger: desk ? 0.045 : 0.03 },
            'h+=0.05');
        }
        if (headItems.length) {
          tl.to(headItems, {
            opacity: 1, y: 0, duration: 0.8, stagger: 0.1
          }, 'h+=0.2');
        }
      }
    }

    /* ================================================================
       第二部分：滚动动效（intro 范围之外的 .reveal、行遮罩、图片、视差）
       ================================================================ */
    function scrollFx(desk) {
      if (!hasST) {
        /* 没有 ScrollTrigger：全部直接显示，不许有内容藏着 */
        gsap.set('.reveal', { opacity: 1, y: 0 });
        gsap.set('.line', { yPercent: 0 });
        gsap.set('.img-reveal', { clipPath: 'inset(-1% -1% -1% -1%)' });
        gsap.set('.img-reveal img', { scale: 1 });
        return;
      }

      /* —— 区块内元素：依次 stagger 淡入（intro 范围外） ——
         原则：一个元素的位移只能有一个所有者。这里把所有 .reveal 统一交给
         批量补间，不再为任何区块开例外——开了例外，被排除的元素就没人复位。 */
      var rest = Array.prototype.slice.call(document.querySelectorAll('.reveal')).filter(function (el) {
        return !el.closest(INTRO_SCOPE);
      });
      if (rest.length) {
        ScrollTrigger.batch(rest, {
          start: 'top 92%',
          once: true,
          onEnter: function (batch) {
            /* 不 clearProps:'transform'：CSS 的 .motion .reveal 初始态是
               translateY(28px)，清掉内联 transform 会被样式表重新拉回去 */
            gsap.to(batch, {
              opacity: 1, y: 0, duration: 0.9, ease: EASE,
              stagger: 0.08, overwrite: true
            });
          }
        });
        /* 保险：最贴近页面底部的元素可能永远够不到触发线（差一像素的坑），
           滚到接近底部时把还没显示的全部显示出来 */
        ScrollTrigger.create({
          start: function () { return ScrollTrigger.maxScroll(window) - 2; },
          end: function () { return ScrollTrigger.maxScroll(window); },
          once: true,
          onEnter: function () {
            var hidden = rest.filter(function (el) {
              return parseFloat(getComputedStyle(el).opacity) < 1;
            });
            if (hidden.length) {
              gsap.to(hidden, {
                opacity: 1, y: 0, duration: 0.6, ease: EASE,
                stagger: 0.05, overwrite: true
              });
            }
          }
        });
      }

      /* —— 英文大标题：整行遮罩揭开 ——
         .line 的初始位移来自 CSS（translateY(115%)），必须由同一条补间把它复位。
         只要把某个 .line 排除在这条补间之外，它就会永远停在遮罩外，永远不可见。 */
      Array.prototype.forEach.call(document.querySelectorAll('.line-mask .line'), function (line) {
        gsap.fromTo(line, CHARS_FROM, {
          yPercent: 0, y: 0, duration: 1.1, ease: EASE,
          scrollTrigger: { trigger: line.closest('.line-mask'), start: 'top 88%', once: true }
        });
      });

      /* —— 图片揭幕：遮罩自下而上 + 内图 scale 归位 ——
         band（[data-parallax] 图）跳过内图 scale：视差的 scale 1.12 与揭幕归位
         会互相覆盖，band 的呼吸感由 clip 揭幕单独承担 */
      Array.prototype.forEach.call(document.querySelectorAll('.img-reveal'), function (fig) {
        var img = fig.querySelector('img');
        var st = { trigger: fig, start: 'top 85%', once: true };
        gsap.fromTo(fig, { clipPath: 'inset(0 0 100% 0)' }, {
          clipPath: 'inset(0 0 0% 0)', duration: 1.15, ease: 'power4.inOut', scrollTrigger: st
        });
        if (img && !fig.hasAttribute('data-parallax')) {
          gsap.fromTo(img, { scale: 1.18 }, {
            scale: 1, duration: 1.6, ease: 'power3.out',
            scrollTrigger: { trigger: fig, start: 'top 85%', once: true }
          });
        }
      });

      /* —— 轻微视差：仅桌面（移动端关闭，约束 Q8）。
         标记在容器上（band / [data-parallax]），对容器内的 img 做缩放漂移，
         避免对 position:fixed 叠层生效 —— 元素本身是视口固定的，位移无意义 */
      if (desk) {
        Array.prototype.forEach.call(document.querySelectorAll('[data-parallax]'), function (fig) {
          var target = fig.querySelector('img') || fig;
          gsap.fromTo(target, { yPercent: -5, scale: 1.12 }, {
            yPercent: 5, scale: 1.12, ease: 'none',
            scrollTrigger: { trigger: fig, start: 'top bottom', end: 'bottom top', scrub: true }
          });
        });
      }

      /* —— 滚动区的大字 wordmark：逐字进场（intro 范围内的不重复处理） —— */
      Array.prototype.forEach.call(document.querySelectorAll('[data-motion="chars"]'), function (el) {
        if (el.closest(INTRO_SCOPE) || el.dataset.charDone) return;
        var cs = splitChars(el);
        if (!cs.length) return;
        ScrollTrigger.create({
          trigger: el, start: 'top 92%', once: true,
          onEnter: function () {
            gsap.fromTo(cs, CHARS_FROM, {
              yPercent: 0, y: 0, duration: 1, stagger: 0.035, ease: EASE
            });
          }
        });
      });

      ScrollTrigger.refresh();
    }

    /* ================================================================
       第三部分：GSAP 化跑马灯（gsap.com 式）
       - 轨道（.marquee-track.motion）交给 GSAP：xPercent -50 线性无限循环
       - 无 ScrollTrigger（ST 缺失等降级路径）：退回 CSS keyframes，一行代码都不用写
       - 桌面/移动端都跑（marquee 是纯装饰，移动设备也保留）
       ================================================================ */
    function marqueeFx(desk) {
      var tracks = Array.prototype.slice.call(document.querySelectorAll('.marquee-track.motion'));
      if (!tracks.length) return;
      if (!hasST) {
        /* 无 ST：CSS 循环兜底（site-ui.css 的 @keyframes marquee-x） */
        tracks.forEach(function (tr) { tr.classList.remove('motion'); });
        return;
      }
      tracks.forEach(function (track) {
        /* 速度：data-marquee-duration 放在外层 .marquee 上（与 CSS 同名属性呼应） */
        var box = track.parentElement;
        var dur = parseFloat(box ? box.getAttribute('data-marquee-duration') : null);
        if (!dur || isNaN(dur)) dur = 26;
        /* 两个 group 内容必须等宽（-50% 无缝点）；若第一组带 data-marquee-items，
           用它的 innerHTML 重写第二组，保证任意文案下都无缝 */
        var grp = track.children[0];
        if (grp && grp.getAttribute('data-marquee-items') && track.children[1] && track.children[1].tagName === 'DIV') {
          track.children[1].innerHTML = grp.innerHTML;
        }
        /* 线性无限循环（gsap.com 经典写法；先清旧补间防 mm 重入双份） */
        gsap.killTweensOf(track);
        var loop = gsap.to(track, { xPercent: -50, ease: 'none', duration: dur, repeat: -1 });
        /* 桌面悬停：平滑减速到停（gsap.com 式 timeScale，替代 CSS 硬暂停）；
           只有精确指针设备才有 hover，触屏自动跳过。重入时移除旧监听、
           换绑到新 loop，避免悬停减速作用在被杀掉的旧补间上 */
        if (box) {
          if (box.__marqueeHover) box.removeEventListener('mouseenter', box.__marqueeHover);
          if (box.__marqueeLeave) box.removeEventListener('mouseleave', box.__marqueeLeave);
          box.__marqueeHover = null;
          box.__marqueeLeave = null;
        }
        if (desk && box) {
          box.__marqueeHover = function () {
            gsap.to(loop, { timeScale: 0, duration: 0.5, ease: 'power2.out', overwrite: true });
          };
          box.__marqueeLeave = function () {
            gsap.to(loop, { timeScale: 1, duration: 0.8, ease: 'power2.inOut', overwrite: true });
          };
          box.addEventListener('mouseenter', box.__marqueeHover);
          box.addEventListener('mouseleave', box.__marqueeLeave);
        }
      });
    }

    /* ================================================================
       第四部分：scramble 解码文字（gsap.com 式，手写实现，无需插件）
       - gsap.to(progress) 控制"已锁定字符数"，未锁定的用随机字符池刷新，
         锁定后保持原文字形
       - 目标：[data-scramble]（页脚巨型 wordmark）滚动进视口时解码一次
       - 降级：无 ST 时不触发，原文保留，天然安全
       ================================================================ */
    var SCRAMBLE_CHARS = '▓▒░#@%&*WENCLB0147/\\<>';
    /* 字符列表版：用于已经拆好的逐字 span（hero 名字 / 页标题），
       低频重解码时把字符文本换成随机池，再从左到右逐个锁定回原文 */
    function scrambleChars(chList, text, duration) {
      var state = { p: 0 };
      gsap.to(state, {
        p: 1,
        duration: duration || 1.2,
        ease: 'power1.inOut',
        onUpdate: function () {
          var locked = Math.floor(state.p * text.length);
          for (var j = 0; j < chList.length; j++) {
            var want = text[j] === ' ' ? '\u00A0' : text[j];
            if (j < locked) {
              if (chList[j].textContent !== want) chList[j].textContent = want;
            } else if (document.visibilityState !== 'hidden') {
              chList[j].textContent = SCRAMBLE_CHARS.charAt(Math.floor(Math.random() * SCRAMBLE_CHARS.length));
            }
          }
        },
        onComplete: function () {
          for (var j = 0; j < chList.length; j++) chList[j].textContent = text[j] === ' ' ? '\u00A0' : text[j];
        }
      });
    }
    function scrambleText(el, duration) {
      if (el.dataset.scrambling === '1') return; /* 播放中忽略重复触发，播完可再次播放 */
      el.dataset.scrambling = '1';
      var finalText = el.textContent;
      var len = finalText.length;
      var state = { p: 0 };
      var spans = [];
      el.setAttribute('aria-label', finalText);
      el.textContent = '';
      for (var i = 0; i < len; i++) {
        var s = document.createElement('span');
        s.setAttribute('aria-hidden', 'true');
        s.style.display = 'inline-block';
        s.textContent = finalText[i] === ' ' ? '\u00A0' : SCRAMBLE_CHARS.charAt(Math.floor(Math.random() * SCRAMBLE_CHARS.length));
        el.appendChild(s);
        spans.push(s);
      }
      gsap.to(state, {
        p: 1,
        duration: duration || 1.6,
        ease: 'power1.inOut',
        onUpdate: function () {
          var locked = Math.floor(state.p * len);
          for (var j = 0; j < len; j++) {
            var want = finalText[j] === ' ' ? '\u00A0' : finalText[j];
            if (j < locked) {
              if (spans[j].textContent !== want) spans[j].textContent = want;
            } else if (document.visibilityState !== 'hidden') {
              spans[j].textContent = SCRAMBLE_CHARS.charAt(Math.floor(Math.random() * SCRAMBLE_CHARS.length));
            }
          }
        },
        onComplete: function () {
          for (var j = 0; j < len; j++) spans[j].textContent = finalText[j] === ' ' ? '\u00A0' : finalText[j];
          el.removeAttribute('data-scrambling');
        }
      });
    }
    function scrambleFx() {
      var targets = Array.prototype.slice.call(document.querySelectorAll('[data-scramble]'));
      if (!targets.length) return;
      if (!hasST) {
        /* 没加载 ScrollTrigger 的页面（如阅读页）：加载后直接播一次 */
        function playAll() {
          targets.forEach(function (el) { scrambleText(el, parseFloat(el.dataset.scrambleDuration) || 1.6); });
        }
        if (document.readyState === 'complete') playAll();
        else window.addEventListener('load', playAll);
        return;
      }
      targets.forEach(function (el) {
        ScrollTrigger.create({
          trigger: el, start: 'top 95%', once: true,
          onEnter: function () { scrambleText(el, parseFloat(el.dataset.scrambleDuration) || 1.6); }
        });
      });
    }
    /* 悬停解码：进入时播一次，持续悬停每隔 4 秒重播，移开即停 */
    function scrambleHoverFx() {
      /* 触屏（手机/平板）不绑定 hover 逻辑：解码只在页面加载时播一次 */
      if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
      var targets = Array.prototype.slice.call(document.querySelectorAll('[data-scramble]'));
      targets.forEach(function (el) {
        if (el.dataset.scrambleHover === '1') return; /* matchMedia 重入时避免重复绑定 */
        el.dataset.scrambleHover = '1';
        var timer = null;
        function play() {
          if (el.dataset.scrambling === '1') return;
          scrambleText(el, parseFloat(el.dataset.scrambleDuration) || 1.6);
        }
        el.addEventListener('pointerenter', function (ev) {
          if (ev.pointerType === 'touch') return;
          play();
          clearInterval(timer);
          timer = setInterval(play, 4000);
        });
        el.addEventListener('pointerleave', function () {
          clearInterval(timer);
          timer = null;
        });
      });
    }
    /* 站内页面切换：旧内容先淡出再跳转；浏览器前进/后退与新窗口不接管 */
    function pageTransitionFx() {
      if (root.dataset.pageFx === '1') return; /* 只绑定一次 */
      root.dataset.pageFx = '1';
      document.addEventListener('click', function (ev) {
        if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
        var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
        if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
        var href = a.getAttribute('href');
        if (!href || !/\.html(?:[?#]|$)/i.test(href)) return;
        var url;
        try { url = new URL(a.href, location.href); } catch (err) { return; }
        if (url.origin !== location.origin || url.pathname === location.pathname) return;
        ev.preventDefault();
        root.classList.add('is-leaving');
        setTimeout(function () { location.href = url.href; }, 260);
        setTimeout(function () { root.classList.remove('is-leaving'); }, 1400);
      });
    }

    /* ================================================================
       第五部分：pinned scrub 时间轴 —— 已移除
       原因（第一性）：pin 只在「被钉元素正好占满视口」时成立。
       本页 links 高 1042px > 视口 900px（钉住会切掉底部 142px 的最后一行），
       band 高 630px < 视口 900px（钉住会在下方留 270px 空白）。
       两个 pin 在几何上都不成立，加上 end 写成 '+=0.8'（0.8 像素），
       时间轴实际在 1px 内跑完，只会造成「空白 → 突现」的跳变。
       现在改由 scrollFx 的「进视口即揭幕」负责，单一所有者，无跳变。
       ================================================================ */

    /* ================================================================
       第六部分：微交互点缀（低成本）
       - 表格行 hover：箭头 ↗ 右移 4px + 行底色微变（纯 CSS，见 site-ui.css）
       - 时钟数字跳动：[data-clock-flip] 每秒 y 翻转 150ms
       ================================================================ */
    function clockFx() {
      var clock = document.querySelector('#clock[data-clock-flip]');
      /* 只绑一次：mm 重入会重跑这里，否则每切一次断点就多一个 500ms 计时器
         和一个 visibilitychange 监听，数字会抖动好几遍 */
      if (!clock || clock.dataset.clockFx === '1') return;
      clock.dataset.clockFx = '1';
      var prev = clock.textContent;
      var timer = null;
      function tick() {
        if (clock.textContent !== prev) {
          prev = clock.textContent;
          gsap.fromTo(clock, { y: 8 }, { y: 0, duration: 0.18, ease: 'power2.out', clearProps: 'transform' });
        }
      }
      function start() {
        if (!timer) timer = setInterval(tick, 500);
      }
      /* 页面隐藏时不折腾，回来时再恢复 */
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
          clearInterval(timer);
          timer = null;
        } else {
          start();
        }
      });
      start();
    }

    /* ================================================================
       响应式调度：桌面全量 / 移动端轻量（gsap.matchMedia 显式处理，
       减少动态场景在入口处已排除，不会走到这里）
       ================================================================ */

    /* 断点切换时上一轮补间会被 revert，正在解码的文本可能停在半路
       （满屏 ▓▒░#@），这里按 aria-label 里的原文把它们收尾。
       否则那个 wordmark / 标题会一直显示乱码，直到下次触发解码。 */
    function restoreScrambles() {
      Array.prototype.forEach.call(document.querySelectorAll('[data-scramble]'), function (el) {
        if (el.dataset.scrambling !== '1') return;
        var finalText = el.getAttribute('aria-label');
        if (finalText) el.textContent = finalText;
        delete el.dataset.scrambling;
      });
      Array.prototype.forEach.call(document.querySelectorAll('.hero-name[aria-label], .page-title[aria-label], .read-title[aria-label]'), function (el) {
        var chars = el.querySelectorAll('.char');
        var finalText = el.getAttribute('aria-label');
        if (!chars.length || !finalText || finalText.length !== chars.length) return;
        Array.prototype.forEach.call(chars, function (c, i) {
          var want = finalText[i] === ' ' ? '\u00A0' : finalText[i];
          if (c.textContent !== want) c.textContent = want;
        });
      });
    }

    var mm = gsap.matchMedia();
    mm.add({
      desk: '(min-width: 48em) and (prefers-reduced-motion: no-preference)',
      mobile: '(max-width: 47.9937em) and (prefers-reduced-motion: no-preference)'
    }, function (ctx) {
      var desk = ctx.conditions.desk;
      /* mm 重入（断点变化）时清掉上一轮的 hero 重解码计时器，防止双份 */
      if (heroRescramble) { clearInterval(heroRescramble); heroRescramble = null; }
      /* revert 会把进行中的解码打断在半路，先收尾再重排 */
      restoreScrambles();
      intro(desk);
      scrollFx(desk);
      marqueeFx(desk);
      scrambleFx();
      scrambleHoverFx();
      clockFx();
    });

  } catch (err) {
    bail();
  }
})();

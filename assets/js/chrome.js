/*
 * chrome.js —— 页面外壳的状态（导航吸顶 / 到页脚自动让位）
 *
 * 只做两件事：
 *   1. 滚动超过 8px 时给吸顶导航加一条发丝分隔线，避免和内容糊在一起；
 *   2. 页脚进入视口时把导航收起 —— 页脚是「结束卡」，
 *      一条浅色横条压在全黑页脚上会把它切断。
 * 键盘焦点进入导航时立刻恢复显示，不会把焦点留在屏幕外。
 */
(function () {
  'use strict';
  var nav = document.querySelector('.nav--sticky');
  if (!nav) return;

  function onScroll() {
    nav.classList.toggle('nav--stuck', window.scrollY > 8);
  }
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  var foot = document.querySelector('.footer');
  if (foot && 'IntersectionObserver' in window) {
    /* 视口顶部 45% 作为触发区：页脚一露头就收起导航，
       否则长页面滚到底时页脚只占屏幕下半截，导航会一直压在中间 */
    var io = new IntersectionObserver(function (entries) {
      nav.classList.toggle('nav--hidden', entries[0].isIntersecting);
    }, { rootMargin: '0px 0px -55% 0px' });
    io.observe(foot);
  }

  nav.addEventListener('focusin', function () {
    nav.classList.remove('nav--hidden');
  });
})();

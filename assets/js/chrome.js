/*
 * chrome.js —— 页面外壳的状态（导航到页脚自动让位）
 *
 * 页脚进入视口时把吸顶导航收起 —— 页脚是「结束卡」，
 * 一条浅色横条压在全黑页脚上会把它切断。
 * 键盘焦点进入导航时立刻恢复显示，不会把焦点留在屏幕外。
 */
(function () {
  'use strict';
  var nav = document.querySelector('.nav--sticky');
  if (!nav) return;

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

// orchestrator/ui/shared/base-css.mjs
// T-616：三台网页台（3082/3083/3084）共享的可访问性/交互基础层。
// 每台在自己的 STYLE_CSS 里内联这一份（等同源码共享），避免三处各写一套、互相漂移。
// 只放「所有台都该有」的规则；各台的品牌色与布局差异留在各自 style.mjs。

export const BASE_CSS = `
/* ---------- T-616 基础层：焦点可见（WCAG 2.4.7） ---------- */
/* 用显式选择器而非 :where()：元素+伪类 (0,1,1) 才能压过组件里的 .cls { outline: none }。 */
a:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible,
textarea:focus-visible, summary:focus-visible, [tabindex]:focus-visible {
  outline: 2px solid var(--focus-ring, var(--accent, #69a7ff));
  outline-offset: 2px;
}
/* 原生控件的主题色跟随品牌色 */
input[type="checkbox"], input[type="radio"], progress { accent-color: var(--accent, #69a7ff); }
button:disabled, .btn:disabled { cursor: not-allowed; }

/* ---------- 减少动效（WCAG 2.3.3）：尊重系统偏好 ---------- */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: .01ms !important;
    scroll-behavior: auto !important;
  }
}

/* ---------- 屏幕阅读器专用文字 ---------- */
.sr-only {
  position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0;
  overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
}

/* ---------- 点击/触控目标（WCAG 2.5.8 网页口径 ≥ 24×24） ---------- */
button, [role="button"], input[type="checkbox"], input[type="radio"] { min-height: 24px; }
button { touch-action: manipulation; }
`;

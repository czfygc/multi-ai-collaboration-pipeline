// review-flow.mjs - 审查流程核心逻辑
// 从 orchestrate.mjs 提取
//
// T-82（2026-10-16，T-73 对1 孪生收敛）：本模块原三份同名独立实现
// （loadReviewersYaml/loadEnabledReviewers/parseArchitectYaml，含 REVIEWERS_YAML 本地常量）
// 已废除，降为转出口——加载/解析唯一事实源 = lib/reviewers.mjs（T-61 P2）+ lib/architect.mjs（T-61 P7）。
// 收敛依据：orchestrator/audit-evidence/t73-twin-convergence-eval-20261016.md 对1（M4 PASS）。
// 调用方核证（2026-10-16 全仓 rg）：三导出零外部消费方——orchestrate.mjs 自 T-61 起直接
// import lib 版；loadReviewersYamlFull 为内部死码一并移除；lib 版 loadEnabledReviewers 的
// 缺失/空/零启用 FATAL exit(1) 语义与原实现一致（"缺失即退出"未放宽）。
// 契约注记：loadReviewersYaml 转口后为 lib 版契约（返回完整 doc、缺失/解析失败返回 {}，
// 不再返回 reviewers_role 数组、不再 process.exit）——零调用方，无行为风险。
//
// V2 闸门升级方案 §8 item 1（Director 已拍板）：第 3 闸拆分为两段独立结论，避免“对错与质量混在一起”。
//   3a 规格符合：交叉复核一遍过，判定“改的是否对、是否按规格改”；
//   3b 代码质量：独立再走一遍，判定“代码本身是否干净、可维护、是否引入新技术债”。
// 两段各自出结论，互不掩盖；任一段 FAIL 即整轮审查不通过。本模块只承担契约定义与导出，
// 具体两段结论的打印与汇总由 orchestrate.mjs 审查阶段按本常量段产出。
export const REVIEW_STAGE_3A = '3a-规格符合';
export const REVIEW_STAGE_3B = '3b-代码质量';
export function reviewStage3Label(stage) {
  return stage === '3a' ? REVIEW_STAGE_3A : stage === '3b' ? REVIEW_STAGE_3B : String(stage);
}
export { loadReviewersYaml, loadEnabledReviewers } from './lib/reviewers.mjs';
export { parseArchitectYaml } from './lib/architect.mjs';

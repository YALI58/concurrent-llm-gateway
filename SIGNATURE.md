# SIGNATURE.md — what makes this repo not-a-template

**Persona:** 把 AI 服务推上生产的后端开发
**Complaint (verbatim):** 「demo 跑得好好的，一上并发线程池就爆、下游一慢全链路堵死、预算一晚上烧穿——没人告诉我该在哪一层设闸。」

**Design DNA（组合方案：主体方向1 / 侧栏方向3 / 顶栏方向2）**
- Layout: 主舞台 canvas 全宽 + 侧栏 bullet KPI 列 280px + 顶栏告警灯排 48px；max-width 1280px；radius 8px；gaps 12px
- Surface: bg `#0F172A` / card `#1B2336` / fg `#F8FAFC` / 健康流 `#22C55E` / 熔断红 `#EF4444` / 琥珀告警 `#D97706` / border `#475569`；glassmorphism 面板（blur 12px）
- Behavior: 粒子流 motion 由真实 SSE 事件驱动；熔断 slam 220ms cubic-bezier(.2,.9,.3,1.2)；告警灯闪 1Hz；reduced-motion → 静态快照回退
- Type: 遥测数字 IBM Plex Mono 400/700（tabular figures）；标签 Noto Sans SC 400/500/700

**Exclusions**
- 无 emoji 图标（SVG only）；无渐变 hero；无与真实事件无关的装饰动画；token 文件外裸 hex 即缺陷；reduced-motion 无静态回退即缺陷；状态不得只靠颜色（文字+形状双通道）

**Tokens**
- Path: `src/main/resources/static/tokens.css`；角色：--bg/--card/--fg/--flow/--alarm/--warn/--border/--mono/--sans

**Signature**
- Move: 治理遥测三元组（熔断状态/预算余量/舱壁深度）以等宽 tabular 条贯穿全 UI
- Lands at: ① 每条血管底部 canvas 渲染条 ② 顶栏告警灯排 ③ 侧栏 bullet KPI 卡（预算/队列 vs 上限带目标标记）
- Test: e2e 断言三元组文本在 ≥3 处 DOM 且随 SSE 事件更新；/gateway/call 响应头携带同三元组

**Screens**
- 主舞台: default / empty(首事件前) / loading(SSE 连接中) / error(SSE 断+stale 徽章) / long(多通道) / narrow(390px 侧栏折叠到舞台下)

**Data handoff**
- Expected shapes: SSE 事件 `{type: request|breaker|budget|bulkhead, channel, state, ts}`；`/gateway/stats` 快照 `{channels:[{name,breakerState,queueDepth,throughput,p99}], budgetRemaining, rateLimit}`
- Must stay dumb (props in, no fetch): bullet KPI 卡、告警灯排、血管渲染条（canvas 舞台订阅 SSE，其余纯 props）

# BLUEPRINT.md — concurrent-llm-gateway（文件 #0）

> 批准：用户「按你推荐的来」（2026-12-25）· 前端方向=组合方案（主体方向1血管实验室 / 侧栏方向3 bullet chart / 顶栏方向2告警灯排）
> **Delta 声明**：原蓝图范围锁「不做 UI 测试台」被用户新需求推翻 → UI 进蓝图（批 4 静态屏 / 批 5 接真数据），批次数 4→6。

## §1 成功判据
- SC1 100 并发 fast 通道零错误；stats P99（下游延迟）< 200ms；wall P99 < 200ms 在 **bulkhead-core=64 压测实例**上判定（吞吐探测配置）；生产配置 core=4 的排队主导行为由 SC4/舱壁测试与 loadtest.sh Part A 如实报告（不隐瞒配置差异）
- SC2 200 线程并发抢 budget=100：零超卖（consumed ≤ 100）且计数精确等于成功数
- SC3 flaky 通道失败率越阈触发 OPEN→HALF_OPEN→CLOSED，状态转换可观测（遥测头+UI）
- SC4 stall 通道占满自身舱壁时，fast 通道 P99 不受影响（隔离生效）
- SC5 并发下实际 QPS ≤ 配置阈值（令牌桶生效）
- SC6 UI：粒子=真实事件驱动；SSE 断时显示 stale 徽章；遥测三元组在 ≥3 处 DOM 呈现

## §2 设计原则
- 治理在网关层单点收敛，业务代码不撒闸
- 确定性压测优先：mock 下游，不烧真 token（可复现）
- 每个并发原语暴露不变量计数器/状态，遥测可见
- 正确性优先于极限吞吐（CAS 无锁但允许保守近似并声明）

## §3 流程全图
request → 限流 acquire → 熔断检查 → 舱壁 submit(通道池) → mock 下游 → 失败退避×2 → 预算 consume → 响应+遥测头
失败路：限流 429 / 熔断 OPEN 503 快拒 / 舱壁满 429 / 重试尽 500 / 预算尽 503 / SSE 断→UI stale

## §4 文件清单
pom.xml · GatewayApplication · core/{TokenBucketRateLimiter, CircuitBreaker, BulkheadExecutor, BudgetLedger, RetryPolicy, MockLlmDownstream, GatewayService} · web/{GatewayController, TelemetryHeaders, EventStream(SSE)} · resources/application.yaml · resources/static/{index.html, tokens.css, app.js} · tests/{BudgetLedgerConcurrencyTest, CircuitBreakerStateTest, BulkheadIsolationTest, TokenBucketRateLimiterTest, GatewayLoadTest, UiSignatureTest(e2e)} · scripts/loadtest.sh · BLUEPRINT/SIGNATURE/README/.gitignore

## §5 批次（delta：批 7 机制检视页，用户要求「后果页+机制页」双页）
- B7 并发机制检视页：原语内建计数器（CAS 重试/线程池活跃/队列占用/熔断转换次数）+ GET /gateway/mechanics + static/mechanics.html（两页互链）
- B1 并发原语+并发单测（mvn test 可跑）
- B2 网关服务+REST+mock 下游+遥测头（curl 可跑）
- B3 压测验收（JUnit load + loadtest.sh 出 SC1-SC5 数字）
- B4 UI 静态屏（fake data，血管舞台+bullet 侧栏+告警顶栏）
- B5 UI 接真数据（SSE 事件流）+ e2e 识图验收
- B6 README + git 提交推送

## §6 验收
B1 mvn test 绿；B2 curl 单请求+遥测头存在；B3 SC1-SC5 数字落盘 logs/loadtest.txt；B4 识图静态断言（无溢出/命中/stale 默认）；B5 遥测三元组 ≥3 处+事件驱动断言；终验 clone 后 mvn test + loadtest.sh + e2e 复现

## §7 范围锁
不做真 LLM 调用；不做分布式多实例协调；不做鉴权/多租户；预算内存态不持久化；不做虚拟线程（JDK17 平台池，简历注迁移路径）

## §8 决策点（已定）
A mock 下游 ✔ · B JDK17 平台池 ✔ · C JUnit+shell 双 harness ✔ · D 独立仓库 ✔ · E 前端组合方案 ✔

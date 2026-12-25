# concurrent-llm-gateway — 高并发 LLM 调用治理网关（AI 时代）

> demo 跑得好好的，一上并发线程池就爆、下游一慢全链路堵死、预算一晚上烧穿——
> 这个项目回答「该在哪一层设闸」：限流、熔断、舱壁、预算四道闸收敛在网关单点，
> 每道闸的不变量由并发单测与压测断言，UI 用血管实验室把治理状态画成看得见的生理结构。

## 四道闸（并发原语 + 不变量证明）

| 闸 | 原语 | 并发不变量（单测断言） |
|---|---|---|
| 限流 | TokenBucketRateLimiter（CAS 无锁令牌桶） | 50 线程抢容量 5 的桶 → 成功恰 5 |
| 熔断 | CircuitBreaker（CLOSED/OPEN/HALF_OPEN 状态机 + 无锁环形窗口） | 20 失败→OPEN 快拒；超时→HALF_OPEN 探测；探测败→回 OPEN；冷启动不误熔断 |
| 舱壁 | BulkheadExecutor（每通道独立池+有界队列+AbortPolicy） | 慢通道堵死后第三请求结构性拒绝，健康通道照常返回 |
| 预算 | BudgetLedger（CAS 零超卖） | 200 线程抢 budget=100 → 成功恰 100 |

重试风暴防线：RetryPolicy 指数退避+抖动，重试封顶 3 次。

## 快速开始

```bash
mvn -DskipTests package
java -jar target/concurrent-llm-gateway-0.1.0.jar     # :9200
# UI: http://127.0.0.1:9200/  （血管实验室：粒子流/熔断环 slam/舱壁鼓胀/告警灯排/bullet 侧栏）
```

```bash
curl -X POST localhost:9200/gateway/call -H 'Content-Type: application/json' \
  -d '{"channel":"fast","prompt":"hi"}'
# 响应头带治理遥测三元组：X-Telemetry-Breaker / X-Telemetry-Budget / X-Telemetry-Bulkhead
curl localhost:9200/gateway/stats        # 通道快照（熔断态/队列深度/吞吐/p99）
curl -N localhost:9200/gateway/stream    # SSE 治理事件流
```

通道：fast(50ms 恒成功) / slow(2s) / flaky(每第 3 次失败) / stall(挂 60s) / dead(恒失败)——mock 下游，压测可复现不烧真 token。

## 验收（clone 后可复现）

```bash
mvn test                      # 12 单测：并发不变量 + 状态机 + 隔离 + 压测
bash scripts/loadtest.sh      # HTTP 压测：100 并发(限流硬顶) + capped 实例硬顶验证 → logs/loadtest.txt
cd tests/e2e && npm i && npm run test:e2e        # 静态识图 7 项
node tests/e2e/ui-live-check.mjs                 # 真数据识图 4 项（真熔断反映 UI/预算扣减）
```

实测数字：100 并发 fast 零错误 wallP99=130ms（core=64 压测配置）；HTTP 100 并发 52 成功+48 限流 429；
dead×20→21 发 503 circuit-open；6s 后 HALF_OPEN 探测失败回 OPEN。

## 结构

```
src/main/java/com/gateway/
├── core/   四道闸原语 + MockLlmDownstream + GatewayService(管线) + GatewayEvents(SSE 源)
├── web/    GatewayController(REST+SSE+遥测头) 
└── resources/static/  血管实验室 UI（tokens.css/index.html/app.js）
tests/e2e/  识图验收（puppeteer DOM 断言，不看截图）
scripts/loadtest.sh    HTTP 压测
```

## 技术栈

Java 17 · Spring Boot 4.1 · 无 LLM 真调用（mock 下游确定性压测）· 虚拟线程迁移路径：JDK21 后 BulkheadExecutor 可换 virtual-thread-per-task（蓝图范围锁声明 JDK17）

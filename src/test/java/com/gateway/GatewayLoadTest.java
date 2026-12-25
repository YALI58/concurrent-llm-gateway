/*
 * 语言: Java 17 · 文件: GatewayLoadTest.java · 靶: SC1/SC5 的进程级压测证明
 * 手工装配 GatewayService（不引 Spring 上下文）：压测实例 bulkhead-core=64（吞吐探测配置，
 * 蓝图 SC1 delta 已声明）；限流实例 capacity=5/refill=0 验证 QPS 硬顶
 */
package com.gateway;

import com.gateway.core.BudgetLedger;
import com.gateway.core.BulkheadExecutor;
import com.gateway.core.GatewayEvents;
import com.gateway.core.GatewayProps;
import com.gateway.core.GatewayService;
import com.gateway.core.MockLlmDownstream;
import com.gateway.core.RetryPolicy;
import com.gateway.core.TokenBucketRateLimiter;
import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class GatewayLoadTest {

    private GatewayService service(int bulkheadCore, long rateCapacity, double refill) {
        return new GatewayService(
                new MockLlmDownstream(),
                new BulkheadExecutor(bulkheadCore, bulkheadCore * 2),
                new BudgetLedger(10000),
                new TokenBucketRateLimiter(rateCapacity, refill),
                new RetryPolicy(1, 10),
                new GatewayEvents(),
                new GatewayProps());
    }

    @Test
    void hundredConcurrentFastZeroErrorsAndP99Under200ms() throws Exception {
        GatewayService svc = service(64, 500, 500);
        int n = 100;
        long[] latencies = new long[n];
        AtomicInteger errors = new AtomicInteger();
        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(n);

        for (int i = 0; i < n; i++) {
            final int idx = i;
            new Thread(() -> {
                try {
                    start.await();
                    long t0 = System.nanoTime();
                    try {
                        svc.call("fast", "load");
                    } finally {
                        latencies[idx] = (System.nanoTime() - t0) / 1_000_000;
                    }
                } catch (Exception e) {
                    errors.incrementAndGet();
                } finally {
                    done.countDown();
                }
            }).start();
        }
        long t0 = System.nanoTime();
        start.countDown();
        assertTrue(done.await(30, TimeUnit.SECONDS), "100 并发应在 30s 内收敛");
        long wallMs = (System.nanoTime() - t0) / 1_000_000;

        assertEquals(0, errors.get(), "零错误");
        assertEquals(100, svc.stats("fast").count());
        long[] sorted = latencies.clone();
        Arrays.sort(sorted);
        long p99 = sorted[99];
        assertTrue(p99 < 200, "wall P99 应 < 200ms，实际 " + p99);
        assertTrue(svc.stats("fast").p99Ms() < 200, "下游 P99 应 < 200ms");
        System.out.println("[loadtest] 100 并发 fast: errors=0 wallP99=" + p99
                + "ms downstreamP99=" + svc.stats("fast").p99Ms() + "ms totalWall=" + wallMs + "ms");
    }

    @Test
    void rateLimitCapsAcceptedRequestsHard() throws Exception {
        GatewayService svc = service(16, 5, 0); // capacity=5, refill=0 → 硬顶 5
        int n = 50;
        AtomicInteger accepted = new AtomicInteger();
        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(n);
        for (int i = 0; i < n; i++) {
            new Thread(() -> {
                try {
                    start.await();
                    try {
                        svc.call("fast", "x");
                        accepted.incrementAndGet();
                    } catch (GatewayService.RateLimitedException ignored) {
                        // 预期拒绝
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                } finally {
                    done.countDown();
                }
            }).start();
        }
        start.countDown();
        assertTrue(done.await(30, TimeUnit.SECONDS));
        assertEquals(5, accepted.get(), "并发下成功数恰等于桶容量（SC5 硬顶）");
    }
}

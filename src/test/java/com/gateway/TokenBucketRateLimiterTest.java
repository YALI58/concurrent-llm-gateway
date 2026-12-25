/*
 * 语言: Java 17 · 靶: TokenBucketRateLimiter 并发容量约束（SC5 的单元级证明）
 */
package com.gateway;

import com.gateway.core.TokenBucketRateLimiter;
import org.junit.jupiter.api.Test;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class TokenBucketRateLimiterTest {

    @Test
    void capacityIsHardCeilingUnderConcurrency() throws Exception {
        // refill=0 隔离容量语义：50 线程并发抢，成功数恰等于容量
        TokenBucketRateLimiter rl = new TokenBucketRateLimiter(5, 0);
        int threads = 50;
        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(threads);
        AtomicInteger success = new AtomicInteger();
        for (int i = 0; i < threads; i++) {
            new Thread(() -> {
                try {
                    start.await();
                    if (rl.tryAcquire()) {
                        success.incrementAndGet();
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                } finally {
                    done.countDown();
                }
            }).start();
        }
        start.countDown();
        assertTrue(done.await(10, TimeUnit.SECONDS));
        assertEquals(5, success.get(), "并发下成功数不得超过桶容量");
    }

    @Test
    void sequentialAcquireDrainsThenRefills() throws Exception {
        TokenBucketRateLimiter rl = new TokenBucketRateLimiter(5, 10); // 10 token/s
        int drained = 0;
        while (rl.tryAcquire()) {
            drained++;
            if (drained > 20) break; // 防死循环保险
        }
        assertEquals(5, drained);
        assertFalse(rl.tryAcquire());
        Thread.sleep(250); // refill ≈ 2.5 token
        int refilled = 0;
        while (rl.tryAcquire() && refilled < 5) {
            refilled++;
        }
        assertTrue(refilled >= 1 && refilled <= 3, "refill 后应可再取 1-3 个，实际 " + refilled);
    }
}

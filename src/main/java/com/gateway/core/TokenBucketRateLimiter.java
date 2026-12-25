/*
 * 语言: Java 17 · 文件: TokenBucketRateLimiter.java · 靶: 并发安全令牌桶（CAS 无锁）
 * 令牌以纳秒精度累积存储（1 token = 1e9 nano-units），refill = elapsedNs × rate；
 * tryAcquire 为 CAS 循环：读 → 算 refill → CAS 写回 → 取整令牌，竞争输则重试——无锁无排队放大
 */
package com.gateway.core;

import java.util.concurrent.atomic.AtomicLong;

public class TokenBucketRateLimiter {

    private static final long SCALE = 1_000_000_000L;

    private final long capacityNano;
    private final double refillPerSecond;
    private final AtomicLong tokensNano;
    private final AtomicLong lastRefillNano;

    public TokenBucketRateLimiter(long capacityTokens, double refillPerSecond) {
        this.capacityNano = capacityTokens * SCALE;
        this.refillPerSecond = refillPerSecond;
        this.tokensNano = new AtomicLong(capacityNano);
        this.lastRefillNano = new AtomicLong(System.nanoTime());
    }

    public boolean tryAcquire() {
        while (true) {
            long now = System.nanoTime();
            long last = lastRefillNano.get();
            long cur = tokensNano.get();
            long refilled = Math.min(capacityNano, cur + (long) ((now - last) * refillPerSecond));
            if (refilled < SCALE) {
                return false;
            }
            if (tokensNano.compareAndSet(cur, refilled - SCALE)) {
                if (now != last) {
                    lastRefillNano.compareAndSet(last, now);
                }
                return true;
            }
            // CAS 竞争输：重读重试
        }
    }

    /** 当前可用整令牌数（含 refill 推算，只读快照） */
    public long availableTokens() {
        long now = System.nanoTime();
        long refilled = Math.min(capacityNano, tokensNano.get() + (long) ((now - lastRefillNano.get()) * refillPerSecond));
        return refilled / SCALE;
    }
}

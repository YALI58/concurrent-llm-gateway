/*
 * 语言: Java 17 · 文件: RetryPolicy.java · 靶: 指数退避+抖动重试（重试风暴的防线）
 * 退避 = base × 2^attempt + 随机抖动（防同步重试洪峰）；耗尽后抛最后一次异常——
 * 重试次数封顶是硬约定，绝不无限重试
 */
package com.gateway.core;

import java.util.concurrent.ThreadLocalRandom;
import java.util.function.Supplier;

public class RetryPolicy {

    private final int maxAttempts;
    private final long baseMillis;

    public RetryPolicy(int maxAttempts, long baseMillis) {
        this.maxAttempts = maxAttempts;
        this.baseMillis = baseMillis;
    }

    public <T> T call(Supplier<T> op) {
        Exception last = null;
        for (int attempt = 0; attempt < maxAttempts; attempt++) {
            try {
                return op.get();
            } catch (Exception e) {
                last = e;
                if (attempt < maxAttempts - 1) {
                    sleep(backoffMillis(attempt));
                }
            }
        }
        throw new IllegalStateException("重试耗尽（" + maxAttempts + " 次）: " + last.getMessage(), last);
    }

    private long backoffMillis(int attempt) {
        return baseMillis * (1L << attempt) + ThreadLocalRandom.current().nextLong(baseMillis);
    }

    private void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("退避等待被中断", ie);
        }
    }
}

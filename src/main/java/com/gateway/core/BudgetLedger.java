/*
 * 语言: Java 17 · 文件: BudgetLedger.java · 靶: 并发预算账本（CAS 零超卖）
 * remaining 用 CAS 循环扣减：读 → 检查足量 → CAS 写回，竞争输重试；
 * 硬不变量：任何并发交错下 remaining 永不为负（consumed ≤ budget）——压测断言它
 */
package com.gateway.core;

import java.util.concurrent.atomic.AtomicLong;

public class BudgetLedger {

    private final long initial;
    private final AtomicLong remaining;
    private final AtomicLong attempts = new AtomicLong();
    private final AtomicLong grants = new AtomicLong();
    private final AtomicLong casRetries = new AtomicLong();

    public BudgetLedger(long budget) {
        this.initial = budget;
        this.remaining = new AtomicLong(budget);
    }

    public boolean tryConsume(long n) {
        if (n <= 0) {
            throw new IllegalArgumentException("扣减量必须为正");
        }
        attempts.incrementAndGet();
        while (true) {
            long cur = remaining.get();
            if (cur < n) {
                return false;
            }
            if (remaining.compareAndSet(cur, cur - n)) {
                grants.incrementAndGet();
                return true;
            }
            casRetries.incrementAndGet();
        }
    }

    public long attempts() { return attempts.get(); }
    public long grants() { return grants.get(); }
    public long casRetries() { return casRetries.get(); }

    public long remaining() {
        return remaining.get();
    }

    public long consumed() {
        return initial - remaining.get();
    }
}

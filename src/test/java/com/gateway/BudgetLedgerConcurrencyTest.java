/*
 * 语言: Java 17 · 靶: BudgetLedger 并发零超卖（SC2 的单元级证明）
 */
package com.gateway;

import com.gateway.core.BudgetLedger;
import org.junit.jupiter.api.Test;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class BudgetLedgerConcurrencyTest {

    @Test
    void twoHundredThreadsNeverOversell() throws Exception {
        BudgetLedger ledger = new BudgetLedger(100);
        int threads = 200;
        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(threads);
        AtomicInteger success = new AtomicInteger();

        for (int i = 0; i < threads; i++) {
            new Thread(() -> {
                try {
                    start.await();
                    if (ledger.tryConsume(1)) {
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
        assertTrue(done.await(10, TimeUnit.SECONDS), "并发线程应在 10s 内收敛");

        // 硬不变量：成功数恰等于预算，remaining 归零，consumed 不超卖
        assertEquals(100, success.get());
        assertEquals(0, ledger.remaining());
        assertEquals(100, ledger.consumed());
    }

    @Test
    void partialConsumeRespectsRemainingBudget() {
        BudgetLedger ledger = new BudgetLedger(100);
        assertTrue(ledger.tryConsume(60));
        assertTrue(ledger.tryConsume(40));
        assertFalse(ledger.tryConsume(1), "预算耗尽后必须拒绝");
        assertEquals(0, ledger.remaining());
    }

    @Test
    void consumeLargerThanBudgetFailsWithoutNegative() {
        BudgetLedger ledger = new BudgetLedger(10);
        assertFalse(ledger.tryConsume(11));
        assertEquals(10, ledger.remaining(), "失败扣减不得污染账本");
    }
}

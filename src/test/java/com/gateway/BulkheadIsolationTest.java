/*
 * 语言: Java 17 · 靶: BulkheadExecutor 通道隔离（SC4 的单元级证明）
 */
package com.gateway;

import com.gateway.core.BulkheadExecutor;
import org.junit.jupiter.api.Test;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

class BulkheadIsolationTest {

    @Test
    void saturatedChannelRejectsWhileHealthyChannelFlows() throws Exception {
        BulkheadExecutor ex = new BulkheadExecutor(1, 1); // core=1, queue=1
        CountDownLatch block = new CountDownLatch(1);
        try {
            // 占满唯一线程 + 唯一队列位
            ex.submit("slow", () -> {
                try {
                    block.await(5, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
                return 1;
            });
            ex.submit("slow", () -> 2); // 进队列
            assertEquals(1, ex.queueDepth("slow"));

            // 第三个入舱请求被拒——舱壁结构性拒绝，而非拖垮别人
            assertThrows(BulkheadExecutor.BulkheadFullException.class,
                    () -> ex.submit("slow", () -> 3));

            // 隔离生效：健康通道不受 slow 通道堵死影响
            assertEquals(0, ex.queueDepth("fast"));
            assertEquals(42, ex.submit("fast", () -> 42).get(2, TimeUnit.SECONDS));
        } finally {
            block.countDown();
            ex.shutdown();
        }
    }
}

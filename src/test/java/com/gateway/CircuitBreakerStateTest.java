/*
 * 语言: Java 17 · 靶: CircuitBreaker 状态机转换（SC3 的单元级证明）
 */
package com.gateway;

import com.gateway.core.CircuitBreaker;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class CircuitBreakerStateTest {

    private CircuitBreaker trippedBreaker() {
        CircuitBreaker cb = new CircuitBreaker(20, 0.5, 80, 1);
        for (int i = 0; i < 20; i++) {
            cb.recordFailure();
        }
        return cb;
    }

    @Test
    void failureRateTripsOpenAndBlocksRequests() {
        CircuitBreaker cb = trippedBreaker();
        assertEquals(CircuitBreaker.State.OPEN, cb.state());
        assertFalse(cb.allowRequest(), "OPEN 态必须快拒");
    }

    @Test
    void openTimesOutToHalfOpenAndProbeSuccessCloses() throws Exception {
        CircuitBreaker cb = trippedBreaker();
        Thread.sleep(120);
        assertEquals(CircuitBreaker.State.HALF_OPEN, cb.state(), "OPEN 超时后应进入 HALF_OPEN");
        assertTrue(cb.allowRequest(), "HALF_OPEN 应放探测请求");
        cb.recordSuccess();
        assertEquals(CircuitBreaker.State.CLOSED, cb.state(), "探测成功应回 CLOSED");
        assertTrue(cb.allowRequest());
    }

    @Test
    void halfOpenProbeFailureReTripsOpen() throws Exception {
        CircuitBreaker cb = trippedBreaker();
        Thread.sleep(120);
        assertTrue(cb.allowRequest());
        cb.recordFailure();
        assertEquals(CircuitBreaker.State.OPEN, cb.state(), "探测失败应回 OPEN");
        assertFalse(cb.allowRequest());
    }

    @Test
    void shortWindowDoesNotTripPrematurely() {
        CircuitBreaker cb = new CircuitBreaker(20, 0.5, 80, 1);
        for (int i = 0; i < 10; i++) {
            cb.recordFailure(); // 窗口未满（10/20）不判定
        }
        assertEquals(CircuitBreaker.State.CLOSED, cb.state(), "冷启动窗口未满不得误熔断");
    }
}

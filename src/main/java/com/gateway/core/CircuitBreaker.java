/*
 * 语言: Java 17 · 文件: CircuitBreaker.java · 靶: 熔断状态机（CLOSED/OPEN/HALF_OPEN）
 * 状态 AtomicReference + 无锁环形窗口统计失败率；OPEN 超时后 CAS 进 HALF_OPEN 放探测请求，
 * 探测成功回 CLOSED、失败回 OPEN——状态转换全部可观测（state() 公开）
 */
package com.gateway.core;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

public class CircuitBreaker {

    public enum State { CLOSED, OPEN, HALF_OPEN }

    private final int windowSize;
    private final double failureThreshold;
    private final long openMillis;
    private final int halfOpenProbeLimit;

    private final AtomicReference<State> state = new AtomicReference<>(State.CLOSED);
    private final AtomicBoolean[] ring;
    private final AtomicInteger ringIndex = new AtomicInteger();
    private volatile long openedAtNano;
    private final AtomicInteger halfOpenProbes = new AtomicInteger();
    private final java.util.concurrent.atomic.AtomicLong trips = new java.util.concurrent.atomic.AtomicLong();
    private final java.util.concurrent.atomic.AtomicLong halfOpens = new java.util.concurrent.atomic.AtomicLong();
    private final java.util.concurrent.atomic.AtomicLong closes = new java.util.concurrent.atomic.AtomicLong();

    public CircuitBreaker(int windowSize, double failureThreshold, long openMillis, int halfOpenProbeLimit) {
        this.windowSize = windowSize;
        this.failureThreshold = failureThreshold;
        this.openMillis = openMillis;
        this.halfOpenProbeLimit = halfOpenProbeLimit;
        this.ring = new AtomicBoolean[windowSize];
        for (int i = 0; i < windowSize; i++) {
            ring[i] = new AtomicBoolean(false);
        }
    }

    /** 读取状态；OPEN 且超时则 CAS 推进到 HALF_OPEN（并发下只有一个线程赢） */
    public State state() {
        State s = state.get();
        if (s == State.OPEN && System.nanoTime() - openedAtNano > openMillis * 1_000_000L) {
            if (state.compareAndSet(State.OPEN, State.HALF_OPEN)) {
                halfOpenProbes.set(0);
                halfOpens.incrementAndGet();
            }
            return state.get();
        }
        return s;
    }

    public boolean allowRequest() {
        return switch (state()) {
            case CLOSED -> true;
            case HALF_OPEN -> halfOpenProbes.incrementAndGet() <= halfOpenProbeLimit;
            case OPEN -> false;
        };
    }

    public void recordSuccess() {
        if (state.get() == State.HALF_OPEN) {
            if (state.compareAndSet(State.HALF_OPEN, State.CLOSED)) {
                resetWindow();
                closes.incrementAndGet();
            }
            return;
        }
        record(false);
    }

    public void recordFailure() {
        record(true);
        State s = state.get();
        if (s == State.HALF_OPEN) {
            trip();
        } else if (s == State.CLOSED && failureRateExceeded()) {
            trip();
        }
    }

    private void record(boolean fail) {
        int idx = Math.floorMod(ringIndex.getAndIncrement(), windowSize);
        ring[idx].set(fail);
    }

    private boolean failureRateExceeded() {
        int seen = Math.min(ringIndex.get(), windowSize);
        if (seen < windowSize) {
            return false; // 窗口未满不判定（避免冷启动误熔断）
        }
        int fails = 0;
        for (AtomicBoolean b : ring) {
            if (b.get()) fails++;
        }
        return (double) fails / seen >= failureThreshold;
    }

    private void trip() {
        if (state.compareAndSet(State.CLOSED, State.OPEN) || state.compareAndSet(State.HALF_OPEN, State.OPEN)) {
            openedAtNano = System.nanoTime();
            trips.incrementAndGet();
        }
    }

    public long trips() { return trips.get(); }
    public long halfOpens() { return halfOpens.get(); }
    public long closes() { return closes.get(); }
    public int windowSeen() { return Math.min(ringIndex.get(), windowSize); }
    public int windowFailures() {
        int f = 0;
        for (AtomicBoolean b : ring) if (b.get()) f++;
        return f;
    }

    private void resetWindow() {
        ringIndex.set(0);
        for (AtomicBoolean b : ring) {
            b.set(false);
        }
    }
}

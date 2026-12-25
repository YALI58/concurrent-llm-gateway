/*
 * 语言: Java 17 · 文件: ChannelStats.java · 靶: 通道统计（吞吐/延迟环/p99）
 * 延迟环固定 1024 槽环形缓冲，p99 按需排序副本——统计不阻塞请求路径
 */
package com.gateway.core;

import java.util.Arrays;
import java.util.concurrent.atomic.AtomicLong;

public class ChannelStats {

    private static final int RING = 1024;
    private final AtomicLong count = new AtomicLong();
    private final AtomicLong totalMs = new AtomicLong();
    private final long[] ring = new long[RING];
    private final AtomicLong ringIndex = new AtomicLong();

    public void record(long latencyMs) {
        count.incrementAndGet();
        totalMs.addAndGet(latencyMs);
        ring[(int) Math.floorMod(ringIndex.getAndIncrement(), RING)] = latencyMs;
    }

    public long count() {
        return count.get();
    }

    public double avgMs() {
        long c = count.get();
        return c == 0 ? 0 : (double) totalMs.get() / c;
    }

    public double p99Ms() {
        int seen = (int) Math.min(ringIndex.get(), RING);
        if (seen == 0) return 0;
        long[] copy = Arrays.copyOf(ring, seen);
        Arrays.sort(copy);
        return copy[(int) Math.ceil(seen * 0.99) - 1];
    }
}

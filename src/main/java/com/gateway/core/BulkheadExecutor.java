/*
 * 语言: Java 17 · 文件: BulkheadExecutor.java · 靶: 舱壁隔离（每通道独立线程池+有界队列）
 * 通道池按需创建：core=max 固定线程 + ArrayBlockingQueue(cap) + AbortPolicy；
 * 队列满即拒（BulkheadFullException）——一个通道堵死不波及其他通道，隔离是结构性的而非靠运气
 */
package com.gateway.core;

import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.function.Supplier;

public class BulkheadExecutor {

    public static class BulkheadFullException extends RuntimeException {
        public BulkheadFullException(String channel, int queueCap) {
            super("通道 [" + channel + "] 舱壁已满（队列上限 " + queueCap + "），拒绝入舱");
        }
    }

    private final int corePerChannel;
    private final int queueCap;
    private final ConcurrentHashMap<String, ThreadPoolExecutor> pools = new ConcurrentHashMap<>();

    public BulkheadExecutor(int corePerChannel, int queueCap) {
        this.corePerChannel = corePerChannel;
        this.queueCap = queueCap;
    }

    public <T> CompletableFuture<T> submit(String channel, Supplier<T> task) {
        ThreadPoolExecutor pool = pools.computeIfAbsent(channel,
                c -> new ThreadPoolExecutor(corePerChannel, corePerChannel, 0L,
                        java.util.concurrent.TimeUnit.MILLISECONDS,
                        new ArrayBlockingQueue<>(queueCap), new ThreadPoolExecutor.AbortPolicy()));
        try {
            return CompletableFuture.supplyAsync(task, pool);
        } catch (RejectedExecutionException e) {
            throw new BulkheadFullException(channel, queueCap);
        }
    }

    /** 遥测用：通道队列深度（舱壁鼓胀程度） */
    public int queueDepth(String channel) {
        ThreadPoolExecutor p = pools.get(channel);
        return p == null ? 0 : p.getQueue().size();
    }

    public void shutdown() {
        pools.values().forEach(ExecutorService::shutdownNow);
    }
}

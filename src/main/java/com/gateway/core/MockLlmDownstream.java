/*
 * 语言: Java 17 · 文件: MockLlmDownstream.java · 靶: 确定性 mock 下游（不烧真 token）
 * 四态通道：fast(50ms 恒成功) / slow(2s 成功) / flaky(每第 3 次失败, 计数器确定性可复现) /
 * stall(挂 60s, 用于压舱壁拒绝与隔离)——压测可复现是 mock 下游的存在理由
 */
package com.gateway.core;

import org.springframework.stereotype.Component;

import java.util.concurrent.atomic.AtomicLong;

@Component
public class MockLlmDownstream {

    public static class DownstreamException extends RuntimeException {
        public DownstreamException(String message) {
            super(message);
        }
    }

    private final AtomicLong flakySeq = new AtomicLong();

    public String call(String channel) {
        switch (channel) {
            case "fast" -> sleep(50);
            case "slow" -> sleep(2000);
            case "flaky" -> {
                sleep(50);
                if (flakySeq.incrementAndGet() % 3 == 0) {
                    throw new DownstreamException("flaky 下游第 " + flakySeq.get() + " 次调用失败");
                }
            }
            case "stall" -> sleep(60000);
            case "dead" -> {
                sleep(20);
                throw new DownstreamException("dead 下游恒失败");
            }
            default -> throw new IllegalArgumentException("未知通道: " + channel);
        }
        return "ok-" + channel;
    }

    private void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}

/*
 * 语言: Java 17 · 文件: GatewayService.java · 靶: 请求管线（限流→熔断→舱壁→下游→重试→预算）
 * 治理单点收敛：业务调用方只面对 call()，四道闸的顺序与失败语义在此一处定义；
 * 每通道独立熔断器与统计；每个分支都 publish 治理事件（SSE 源）
 */
package com.gateway.core;

import org.springframework.stereotype.Service;

import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

@Service
public class GatewayService {

    public static class RateLimitedException extends RuntimeException {
        public RateLimitedException() { super("限流拒绝：令牌桶空"); }
    }
    public static class CircuitOpenException extends RuntimeException {
        public CircuitOpenException(String channel) { super("熔断拒绝：通道 [" + channel + "] OPEN"); }
    }
    public static class BudgetExhaustedException extends RuntimeException {
        public BudgetExhaustedException() { super("预算拒绝：每日预算耗尽"); }
    }
    public static class GatewayTimeoutException extends RuntimeException {
        public GatewayTimeoutException(String channel) { super("下游超时：通道 [" + channel + "]"); }
    }
    public static class DownstreamFailedException extends RuntimeException {
        public DownstreamFailedException(String message, Throwable cause) { super(message, cause); }
    }

    private final MockLlmDownstream downstream;
    private final BulkheadExecutor bulkhead;
    private final BudgetLedger budget;
    private final TokenBucketRateLimiter rateLimiter;
    private final RetryPolicy retryPolicy;
    private final GatewayEvents events;
    private final GatewayProps props;

    private final Map<String, CircuitBreaker> breakers = new ConcurrentHashMap<>();
    private final Map<String, ChannelStats> stats = new ConcurrentHashMap<>();

    public GatewayService(MockLlmDownstream downstream, BulkheadExecutor bulkhead,
                          BudgetLedger budget, TokenBucketRateLimiter rateLimiter,
                          RetryPolicy retryPolicy, GatewayEvents events, GatewayProps props) {
        this.downstream = downstream;
        this.bulkhead = bulkhead;
        this.budget = budget;
        this.rateLimiter = rateLimiter;
        this.retryPolicy = retryPolicy;
        this.events = events;
        this.props = props;
    }

    public String call(String channel, String prompt) {
        if (!rateLimiter.tryAcquire()) {
            events.publish(GatewayEvents.event("rejected", channel, "rate-limited"));
            throw new RateLimitedException();
        }
        CircuitBreaker cb = breakers.computeIfAbsent(channel, k ->
                new CircuitBreaker(props.getBreakerWindow(), props.getBreakerThreshold(),
                        props.getBreakerOpenMs(), props.getHalfOpenProbeLimit()));
        if (!cb.allowRequest()) {
            events.publish(GatewayEvents.event("breaker", channel, "open"));
            throw new CircuitOpenException(channel);
        }

        CompletableFuture<String> future;
        try {
            future = bulkhead.submit(channel, () -> {
                long t0 = System.nanoTime();
                String r = retryPolicy.call(() -> downstream.call(channel));
                stats.computeIfAbsent(channel, k -> new ChannelStats())
                        .record((System.nanoTime() - t0) / 1_000_000);
                return r;
            });
        } catch (BulkheadExecutor.BulkheadFullException e) {
            events.publish(GatewayEvents.event("bulkhead", channel, "full"));
            throw e;
        }

        String result;
        try {
            result = future.get(props.getCallTimeoutMs(), TimeUnit.MILLISECONDS);
            cb.recordSuccess();
        } catch (TimeoutException e) {
            future.cancel(true);
            cb.recordFailure();
            events.publish(GatewayEvents.event("rejected", channel, "timeout"));
            throw new GatewayTimeoutException(channel);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            future.cancel(true);
            throw new GatewayTimeoutException(channel);
        } catch (ExecutionException e) {
            cb.recordFailure();
            events.publish(GatewayEvents.event("rejected", channel, "downstream-failed"));
            throw new DownstreamFailedException("下游失败: " + e.getCause().getMessage(), e.getCause());
        }

        if (!budget.tryConsume(1)) {
            events.publish(GatewayEvents.event("budget", channel, "exhausted"));
            throw new BudgetExhaustedException();
        }
        events.publish(GatewayEvents.event("accepted", channel, "ok"));
        return result;
    }

    public CircuitBreaker.State breakerState(String channel) {
        CircuitBreaker cb = breakers.get(channel);
        return cb == null ? CircuitBreaker.State.CLOSED : cb.state();
    }

    public int queueDepth(String channel) {
        return bulkhead.queueDepth(channel);
    }

    public ChannelStats stats(String channel) {
        return stats.getOrDefault(channel, new ChannelStats());
    }

    public BudgetLedger budget() {
        return budget;
    }

    public TokenBucketRateLimiter rateLimiter() {
        return rateLimiter;
    }

    public BulkheadExecutor bulkhead() {
        return bulkhead;
    }

    public CircuitBreaker breaker(String channel) {
        return breakers.computeIfAbsent(channel, k ->
                new CircuitBreaker(props.getBreakerWindow(), props.getBreakerThreshold(),
                        props.getBreakerOpenMs(), props.getHalfOpenProbeLimit()));
    }
}

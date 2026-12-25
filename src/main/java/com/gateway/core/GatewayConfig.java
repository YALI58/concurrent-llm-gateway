/*
 * 语言: Java 17 · 文件: GatewayConfig.java · 靶: 并发原语的 Bean 装配（从 props 构造）
 */
package com.gateway.core;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class GatewayConfig {

    @Bean
    public TokenBucketRateLimiter rateLimiter(GatewayProps props) {
        return new TokenBucketRateLimiter(props.getRateCapacity(), props.getRateRefillPerSecond());
    }

    @Bean
    public BulkheadExecutor bulkheadExecutor(GatewayProps props) {
        return new BulkheadExecutor(props.getBulkheadCore(), props.getBulkheadQueueCap());
    }

    @Bean
    public BudgetLedger budgetLedger(GatewayProps props) {
        return new BudgetLedger(props.getBudgetDaily());
    }

    @Bean
    public RetryPolicy retryPolicy(GatewayProps props) {
        return new RetryPolicy(props.getRetryMaxAttempts(), props.getRetryBaseMs());
    }
}

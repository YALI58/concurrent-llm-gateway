/*
 * 语言: Java 17 · 文件: GatewayProps.java · 靶: gateway.* 配置绑定
 */
package com.gateway.core;

import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

@Data
@Component
@ConfigurationProperties(prefix = "gateway")
public class GatewayProps {

    private long rateCapacity = 50;
    private double rateRefillPerSecond = 50;
    private int breakerWindow = 20;
    private double breakerThreshold = 0.5;
    private long breakerOpenMs = 5000;
    private int halfOpenProbeLimit = 1;
    private int bulkheadCore = 4;
    private int bulkheadQueueCap = 64;
    private long budgetDaily = 100000;
    private long callTimeoutMs = 5000;
    private int retryMaxAttempts = 3;
    private long retryBaseMs = 100;
}

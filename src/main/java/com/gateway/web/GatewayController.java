/*
 * 语言: Java 17 · 文件: GatewayController.java · 靶: REST 入口 + 治理遥测头（signature 落点①）
 * POST /gateway/call      → 请求管线 + 响应携带遥测三元组头
 * GET  /gateway/stats     → 通道快照（熔断状态/队列深度/吞吐/p99）+ 预算余量
 * GET  /gateway/stream    → SSE 治理事件流（UI 订阅源）
 * GET  /gateway/health    → 存活
 */
package com.gateway.web;

import com.gateway.core.BulkheadExecutor;
import com.gateway.core.ChannelStats;
import com.gateway.core.GatewayEvents;
import com.gateway.core.GatewayService;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/gateway")
public class GatewayController {

    private static final List<String> CHANNELS = List.of("fast", "slow", "flaky", "stall", "dead");

    private final GatewayService service;
    private final GatewayEvents events;
    private final com.gateway.core.GatewayProps props;

    public GatewayController(GatewayService service, GatewayEvents events,
                             com.gateway.core.GatewayProps props) {
        this.service = service;
        this.events = events;
        this.props = props;
    }

    @PostMapping("/call")
    public ResponseEntity<Map<String, Object>> call(@RequestBody CallRequest request) {
        String result = service.call(request.channel(), request.prompt());
        return ResponseEntity.ok()
                .headers(telemetryHeaders())
                .body(Map.of("result", result, "channel", request.channel()));
    }

    /** signature 落点①：遥测三元组进响应头（熔断状态/预算余量/舱壁深度） */
    private HttpHeaders telemetryHeaders() {
        HttpHeaders h = new HttpHeaders();
        StringBuilder breaker = new StringBuilder();
        StringBuilder bulkhead = new StringBuilder();
        for (String c : CHANNELS) {
            breaker.append(c).append("=").append(service.breakerState(c)).append(";");
            bulkhead.append(c).append("=").append(service.queueDepth(c)).append(";");
        }
        h.add("X-Telemetry-Breaker", breaker.toString());
        h.add("X-Telemetry-Budget", String.valueOf(service.budget().remaining()));
        h.add("X-Telemetry-Bulkhead", bulkhead.toString());
        return h;
    }

    @GetMapping("/stats")
    public Map<String, Object> stats() {
        List<Map<String, Object>> channels = new ArrayList<>();
        for (String c : CHANNELS) {
            ChannelStats s = service.stats(c);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("name", c);
            row.put("breakerState", service.breakerState(c).name());
            row.put("queueDepth", service.queueDepth(c));
            row.put("count", s.count());
            row.put("avgMs", Math.round(s.avgMs() * 10) / 10.0);
            row.put("p99Ms", s.p99Ms());
            channels.add(row);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("channels", channels);
        out.put("budgetRemaining", service.budget().remaining());
        out.put("budgetCap", props.getBudgetDaily());
        return out;
    }

    @GetMapping(value = "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter stream() {
        SseEmitter emitter = new SseEmitter(0L);
        java.util.function.Consumer<String> listener = json -> {
            try {
                emitter.send(json, MediaType.APPLICATION_JSON);
            } catch (IOException e) {
                emitter.completeWithError(e);
            }
        };
        events.subscribe(listener);
        emitter.onCompletion(() -> events.unsubscribe(listener));
        emitter.onTimeout(() -> events.unsubscribe(listener));
        return emitter;
    }

    /** 并发机制检视快照：CAS 重试 / 线程池 / 队列 / 熔断转换（机制页数据源） */
    @GetMapping("/mechanics")
    public Map<String, Object> mechanics() {
        Map<String, Object> out = new LinkedHashMap<>();
        var rl = service.rateLimiter();
        Map<String, Object> rate = new LinkedHashMap<>();
        rate.put("capacity", rl.capacity());
        rate.put("refillPerSecond", rl.refillPerSecond());
        rate.put("available", rl.availableTokens());
        rate.put("attempts", rl.attempts());
        rate.put("grants", rl.grants());
        rate.put("casRetries", rl.casRetries());
        out.put("rateLimiter", rate);

        var b = service.budget();
        Map<String, Object> budget = new LinkedHashMap<>();
        budget.put("remaining", b.remaining());
        budget.put("cap", props.getBudgetDaily());
        budget.put("attempts", b.attempts());
        budget.put("grants", b.grants());
        budget.put("casRetries", b.casRetries());
        out.put("budget", budget);

        Map<String, Object> bulkhead = new LinkedHashMap<>();
        Map<String, Object> breakers = new LinkedHashMap<>();
        for (String c : CHANNELS) {
            bulkhead.put(c, service.bulkhead().snapshot(c));
            var cb = service.breaker(c);
            Map<String, Object> bm = new LinkedHashMap<>();
            bm.put("state", cb.state().name());
            bm.put("trips", cb.trips());
            bm.put("halfOpens", cb.halfOpens());
            bm.put("closes", cb.closes());
            bm.put("windowSeen", cb.windowSeen());
            bm.put("windowFailures", cb.windowFailures());
            breakers.put(c, bm);
        }
        out.put("bulkhead", bulkhead);
        out.put("breakers", breakers);
        return out;
    }

    @GetMapping("/health")
    public Map<String, String> health() {
        return Map.of("status", "ok", "service", "concurrent-llm-gateway");
    }

    /** 治理拒绝的语义化状态码：429 限流/舱壁满 · 503 熔断/预算 · 504 超时 · 502 下游失败 */
    @org.springframework.web.bind.annotation.ExceptionHandler(GatewayService.RateLimitedException.class)
    public ResponseEntity<Map<String, String>> rateLimited() {
        return error(org.springframework.http.HttpStatus.TOO_MANY_REQUESTS, "rate-limited");
    }

    @org.springframework.web.bind.annotation.ExceptionHandler(BulkheadExecutor.BulkheadFullException.class)
    public ResponseEntity<Map<String, String>> bulkheadFull() {
        return error(org.springframework.http.HttpStatus.TOO_MANY_REQUESTS, "bulkhead-full");
    }

    @org.springframework.web.bind.annotation.ExceptionHandler(GatewayService.CircuitOpenException.class)
    public ResponseEntity<Map<String, String>> circuitOpen() {
        return error(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE, "circuit-open");
    }

    @org.springframework.web.bind.annotation.ExceptionHandler(GatewayService.BudgetExhaustedException.class)
    public ResponseEntity<Map<String, String>> budgetExhausted() {
        return error(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE, "budget-exhausted");
    }

    @org.springframework.web.bind.annotation.ExceptionHandler(GatewayService.GatewayTimeoutException.class)
    public ResponseEntity<Map<String, String>> timeout() {
        return error(org.springframework.http.HttpStatus.GATEWAY_TIMEOUT, "downstream-timeout");
    }

    @org.springframework.web.bind.annotation.ExceptionHandler(GatewayService.DownstreamFailedException.class)
    public ResponseEntity<Map<String, String>> downstreamFailed() {
        return error(org.springframework.http.HttpStatus.BAD_GATEWAY, "downstream-failed");
    }

    @org.springframework.web.bind.annotation.ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Map<String, String>> badRequest(IllegalArgumentException e) {
        return error(org.springframework.http.HttpStatus.BAD_REQUEST, e.getMessage());
    }

    private ResponseEntity<Map<String, String>> error(org.springframework.http.HttpStatus status, String code) {
        return ResponseEntity.status(status)
                .headers(telemetryHeaders())
                .body(Map.of("error", code));
    }

    public record CallRequest(String channel, String prompt) {
    }
}

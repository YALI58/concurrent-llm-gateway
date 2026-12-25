/*
 * 语言: Java 17 · 文件: GatewayEvents.java · 靶: 治理事件总线（SSE 推给 UI 的唯一事件源）
 * 内存 listener 列表（CopyOnWrite）；事件 JSON 由调用方拼装——保持本类零依赖
 */
package com.gateway.core;

import org.springframework.stereotype.Component;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Consumer;

@Component
public class GatewayEvents {

    private final List<Consumer<String>> listeners = new CopyOnWriteArrayList<>();

    public void subscribe(Consumer<String> listener) {
        listeners.add(listener);
    }

    public void unsubscribe(Consumer<String> listener) {
        listeners.remove(listener);
    }

    public void publish(String json) {
        for (Consumer<String> l : listeners) {
            try {
                l.accept(json);
            } catch (Exception ignored) {
                // 单个 listener 异常不影响其他订阅者
            }
        }
    }

    public static String event(String type, String channel, String state) {
        return "{\"type\":\"" + type + "\",\"channel\":\"" + channel + "\",\"state\":\"" + state
                + "\",\"ts\":" + System.currentTimeMillis() + "}";
    }
}

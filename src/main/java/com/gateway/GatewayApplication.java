/*
 * 语言: Java 17 · 文件: GatewayApplication.java · 运行时: Spring Boot 4.1 · 靶: 本机 9200
 */
package com.gateway;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class GatewayApplication {

    public static void main(String[] args) {
        SpringApplication.run(GatewayApplication.class, args);
    }
}

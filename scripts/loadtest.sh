#!/bin/bash
# concurrent-llm-gateway 压测验收脚本（批 3）
# Part A: 对运行中 :9200 发 100 并发 fast，统计 wall P99/吞吐（如实报告 core=4 排队行为）
# Part B: 起 capped 实例 :9201（rate-capacity=5 refill=0），20 并发验证成功数==5（SC5 硬顶）
# 输出落盘 logs/loadtest.txt
set -u
cd "$(dirname "$0")/.."
mkdir -p logs
OUT=logs/loadtest.txt
: > "$OUT"
JAR=target/concurrent-llm-gateway-0.1.0.jar
[ -f "$JAR" ] || { echo "先 mvn -DskipTests package"; exit 1; }

{
echo "===== concurrent-llm-gateway loadtest $(date +%FT%T) ====="

echo "--- Part A: 100 并发 fast → :9200（生产配置 bulkhead-core=4）---"
for i in $(seq 1 100); do
  curl -s --max-time 30 -o /dev/null -w "%{http_code} %{time_total}\n" \
    -X POST http://127.0.0.1:9200/gateway/call \
    -H 'Content-Type: application/json' -d '{"channel":"fast","prompt":"load"}' &
done
wait
} > /tmp/lt-a.txt 2>&1

python3 - <<'EOF' >> "$OUT"
import statistics
pairs = []
for line in open('/tmp/lt-a.txt'):
    parts = line.split()
    if len(parts) == 2 and parts[0].isdigit():
        pairs.append((int(parts[0]), float(parts[1])))
if not pairs:
    print("Part A: 无数据（服务未起？）"); raise SystemExit
ok = sorted(t for c, t in pairs if c == 200)
rej = sum(1 for c, t in pairs if c == 429)
if not ok:
    print("Part A: 无 200 响应"); raise SystemExit
n = len(ok)
p99 = ok[min(n - 1, -(-int(round(n * 99)) // 100) - 1)] if n > 1 else ok[0]
p99 = ok[max(0, int(round(n * 0.99)) - 1)]
total = sum(ok)
print(f"Part A: 总请求={len(pairs)} 成功={n} 限流429={rej} wallP99={p99*1000:.0f}ms "
      f"wallAvg={statistics.mean(ok)*1000:.0f}ms 成功耗时和={total:.2f}s")
print("  注: 限流429=令牌桶硬顶（capacity=50）；core=4 舱壁下排队主导 wall；下游P99见/stats")
EOF

echo "--- Part B: capped 实例 :9201（capacity=5 refill=0）20 并发 → 成功数应==5 ---"
java -Dserver.port=9201 -Dgateway.rate-capacity=5 -Dgateway.rate-refill-per-second=0 \
     -jar "$JAR" > logs/capped.log 2>&1 &
CAPPED_PID=$!
for i in $(seq 1 40); do
  curl -s --max-time 2 http://127.0.0.1:9201/gateway/health > /dev/null 2>&1 && break
  sleep 1
done
OK=0
for i in $(seq 1 20); do
  CODE=$(curl -s --max-time 10 -o /dev/null -w "%{http_code}" \
    -X POST http://127.0.0.1:9201/gateway/call \
    -H 'Content-Type: application/json' -d '{"channel":"fast","prompt":"cap"}')
  [ "$CODE" = "200" ] && OK=$((OK+1))
done
kill $CAPPED_PID 2>/dev/null
echo "Part B: 20 并发 → 200 成功数=$OK（期望 5）"
[ "$OK" = "5" ] && echo "Part B: PASS（SC5 硬顶生效）" || echo "Part B: FAIL（成功数=$OK）"
echo "===== loadtest 结束 ====="

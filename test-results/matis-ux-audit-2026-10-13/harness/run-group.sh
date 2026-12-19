#!/bin/bash
# Группа с камерами: NAME=.. NETC=clean|narrow|burst CPU=0(без предела)|0.6 ./run-group.sh
H=$(cd "$(dirname "$0")" && pwd); cd "$H"; CPU=${CPU:-0}; NAME=${NAME:-s81-group}
LID=7df1a7ae-fa77-4ab4-acb7-db7943e9188d; CODE=758e82a0bbca21932a07183e3f35a90f630d8f7a1ce8c3a21f575af8fadb8ca2
TEACHER=6e81c5b6-964a-4e1e-8577-3e05e1d18f49
live() { for k in $(docker exec znat-redis-1 redis-cli --scan --pattern 'room:*:participants'); do
  docker exec znat-redis-1 redis-cli HVALS "$k" | grep -q '"connected":true' && return 0; done; return 1; }
live && { echo "СТОП: на проде идёт урок"; exit 3; }
docker update --cpus=12 ux-s1 >/dev/null; rm -f ctl/start-shape ctl/start-gen ctl/prod-live
./stand.sh run s81-group.mjs $NAME NETC=${NETC:-clean} SECS=${SECS:-150} ${SLOT:+"SLOT=$SLOT"} ${DOWN:+DOWN=$DOWN} ${BOTH:+BOTH=1} ${NOVB:+NOVB=$NOVB} HINT_s1=${HINT_s1:-0} HINT_s2=${HINT_s2:-0} >/dev/null 2>&1 & DRV=$!
( while kill -0 $DRV 2>/dev/null; do live && { touch ctl/prod-live; docker rm -f ux-driver >/dev/null 2>&1; break; }; sleep 5; done ) & WATCH=$!
wf() { until [ -f ctl/$1 ] || ! kill -0 $DRV 2>/dev/null; do sleep 0.3; done; }
wf start-gen; OUT=../data/$NAME
env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy taskset -c 0,6 /root/loadtest/gen/matis-loadgen -base http://127.0.0.1:3100 \
  -lesson $LID -code $CODE -teacher-id $TEACHER -students 1 -student-video=true -mode discussion -talk-pct 10 -record=false -screen=false \
  -duration 600s -media /root/loadtest/media -tag G -out $OUT/gen.jsonl > $OUT/gen.log 2>&1 & GEN=$!
wf start-shape; [ "$CPU" != 0 ] && docker update --cpus=$CPU ux-s1 >/dev/null
# STALL=мс: короткие заторы приёма у s1 и s2 разом, раз в 4–9 с (пакеты копятся и приходят пачкой, порядок цел).
if [ -n "${STALL:-}" ]; then
  PS="$(docker inspect -f '{{.State.Pid}}' ux-s1) $(docker inspect -f '{{.State.Pid}}' ux-s2)"
  plug() { for p in $PS; do nsenter -t $p -n tc qdisc change dev ifb0 parent 1: handle 2: plug $1; done; }
  for p in $PS; do nsenter -t $p -n tc qdisc replace dev ifb0 parent 1: handle 2: plug limit 4000000; done
  plug release_indefinite
  ( n=0; E=$(( $(date +%s) + ${STALL_FOR:-100000} )); while kill -0 $DRV 2>/dev/null && [ $(date +%s) -lt $E ]; do plug block; sleep $(awk "BEGIN{print $STALL/1000}"); plug release_indefinite; n=$((n+1)); echo $n > ../data/$NAME/stalls.txt; sleep $((4 + RANDOM % 6)); done ) 2>../data/$NAME/stall.err &
fi
cg() { awk '/^(usage_usec|nr_periods|nr_throttled)/{printf "%s ",$2}' /sys/fs/cgroup/system.slice/docker-$(docker inspect -f '{{.Id}}' ux-$1).scope/cpu.stat; }
t0=$(date +%s.%N); A=$(for n in teacher s1 s2; do cg $n; echo; done); sleep 60
t1=$(date +%s.%N); B=$(for n in teacher s1 s2; do cg $n; echo; done)
python3 - "$A" "$B" $t0 $t1 > $OUT/cpu.txt <<'PY'
import sys
a,b=[[list(map(int,l.split())) for l in x.strip().split('\n')] for x in sys.argv[1:3]];dt=float(sys.argv[4])-float(sys.argv[3])
print(' '.join(f"{n}={(y[0]-x[0])/1e6/dt:.2f}ядра" for n,x,y in zip(('teacher','s1','s2'),a,b)))
PY
wait $DRV; kill $GEN 2>/dev/null; docker update --cpus=12 ux-s1 >/dev/null; wait $WATCH 2>/dev/null
[ -f ctl/prod-live ] && { echo "$NAME прерван: на проде начался урок"; exit 3; }
echo "$NAME $(cat $OUT/cpu.txt) $(grep CHECKS $OUT/driver.log)"; grep FAIL $OUT/driver.log | head -3

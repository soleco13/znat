#!/bin/bash
# Серия s81: ждёт, пока на проде нет урока 2 мин подряд; прерванный уроком прогон повторяет. Предел — 5 ч.
cd "$(dirname "$0")"; END=$(( $(date +%s) + 18000 )); UP=0
live() { for k in $(docker exec znat-redis-1 redis-cli --scan --pattern 'room:*:participants'); do
  docker exec znat-redis-1 redis-cli HVALS "$k" | grep -q '"connected":true' && return 0; done; return 1; }
one() { # имя сеть cpu
  while [ $(date +%s) -lt $END ]; do
    q=0; while [ $q -lt 12 ]; do
      [ $(date +%s) -ge $END ] && break 2
      if live; then q=0; [ $UP = 1 ] && { ./stand.sh down; UP=0; }; sleep 20; else q=$((q+1)); [ $UP = 1 ] && break; sleep 10; fi; done
    [ $UP = 0 ] && { ./stand.sh up; UP=1; }
    NAME=$1 NETC=$2 CPU=$3 SECS=120 ./run-group.sh; rc=$?
    [ $rc != 3 ] && return; done; echo "$1: не успел"; }
for r in 1 2; do
  if [ $r = 1 ]; then L="clean:clean:0 burst:burst:0 narrow:narrow:0 cpu:clean:0.35 burstcpu:burst:0.35"; else L="cpu:clean:0.35 narrow:narrow:0 burstcpu:burst:0.35 burst:burst:0 clean:clean:0"; fi
  for x in $L; do IFS=: read n net c <<<"$x"; one g20-$n-$r $net $c; done; done
./stand.sh down
for d in ../data/g20-*; do [ -f $d/cpu.txt ] && python3 analyze-group.py $d; done
echo "--- сеть"; grep -hoE 'qdisc netem 1:[^\\"]*' ../data/g20-*-[12]/netctl.log | sort | uniq -c

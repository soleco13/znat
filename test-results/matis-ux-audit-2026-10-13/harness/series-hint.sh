#!/bin/bash
# Серия запаса видеобуфера s81: ждёт, пока на проде нет урока 2 мин подряд; прерванный уроком прогон повторяет. Предел — 5 ч.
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
export BOTH=1
h() { export HINT_s1=$2 HINT_s2=$3; [ -n "$5" ] && export STALL=$5 || unset STALL; one $1 $4 0; }
h h20-stall-1 400 0 clean 350; h h20-burst-1 400 0 burst ""; h h20-stall-2 0 400 clean 350; h h20-burst-2 0 400 burst ""
./stand.sh down
for d in ../data/h20-*; do [ -f $d/cpu.txt ] && { python3 analyze-group.py $d; grep запас $d/driver.log; echo "заторов $(cat $d/stalls.txt 2>/dev/null) $(head -2 $d/stall.err 2>/dev/null)"; }; done

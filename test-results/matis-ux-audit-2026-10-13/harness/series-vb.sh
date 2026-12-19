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
    NAME=$1 NETC=$2 CPU=$3 SECS=${SECS:-120} ./run-group.sh; rc=$?
    [ $rc != 3 ] && return; done; echo "$1: не успел"; }
export BOTH=1
NOVB=s2 STALL=350 one v19-stall-1 clean 0
NOVB=s1 STALL=350 one v19-stall-2 clean 0
NOVB=s2 one v19-burst burst 0
one v19-clean clean 0
STALL=350 STALL_FOR=90 SECS=230 one v19-recover clean 0
./stand.sh down
for d in ../data/v19-*; do [ -f $d/cpu.txt ] && { python3 analyze-group.py $d; echo "заторов $(cat $d/stalls.txt 2>/dev/null) сбросов звука: $(grep -o '"clientEvent":"audio_lag_reset"' $d/app.log | wc -l) videoBufferMs: $(grep -oE '"videoBufferMs":[0-9]+' $d/app.log | sort | uniq -c | tr '\n' ' ')"; }; done
echo "--- восстановление"; python3 - <<'PP'
import json
S=[json.loads(l) for l in open('../data/v19-recover/samples.jsonl')]
for w in 'bc':
    X=[s for s in S if s['who']==w];t0=X[0]['t'];o=[]
    for p,c in list(zip(X,X[1:]))[::4]:
        pa={x['id']:x for x in p['inA']};f=lambda k:round(max([1000*(v[k]-pa[v['id']][k])/(v['jbe']-pa[v['id']]['jbe']) for v in c['inA'] if v['id'] in pa and v['jbe']>pa[v['id']]['jbe']],default=0))
        o.append(f"{(c['t']-t0)//1000}с:{max([x or 0 for x in c.get('vb',[])],default=0)}/{f('jbm')}/{f('jbd')}")
    print(w,'время:запас/нужда/звук',' '.join(o))
PP

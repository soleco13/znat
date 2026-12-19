import json,sys,statistics as st
def ser(S):
    R=[]
    for p,c in zip(S,S[1:]):
        dt=(c['t']-p['t'])/1000; 
        if dt<=0: continue
        pa={x['id']:x for x in p['inA']};pv={x['id']:x for x in p['inV']};d=[];tg=[];co=[]
        for v in c['inA']:
            o=pa.get(v['id'])
            if o and v['jbe']>o['jbe']:
                n=v['jbe']-o['jbe'];d.append(1000*(v['jbd']-o['jbd'])/n);tg.append(1000*((v.get('jbt')or 0)-(o.get('jbt')or 0))/n)
            if o and v['tot']>o['tot']: co.append(100*((v['conc']-(v.get('silConc')or 0))-(o['conc']-(o.get('silConc')or 0)))/(v['tot']-o['tot']))
        g=lambda f:sum((v.get(f)or 0)-(pv[v['id']].get(f)or 0) for v in c['inV'] if v['id'] in pv)
        lo=g('lost');rc=g('rcv')
        R.append(dict(dt=dt,n=len(c['inV']),d=max(d,default=None),tg=max(tg,default=None),co=max(co,default=None),fz=g('fz'),fzd=g('fzd'),drop=g('drop'),fd=g('fd'),kb=8*g('bytes')/1000/dt,h=[v['h'] for v in c['inV']],loss=100*lo/max(1,lo+rc),vd=(lambda x:max(x) if x else None)([1000*((v.get('jbd')or 0)-(pv[v['id']].get('jbd')or 0))/(v['jbe']-pv[v['id']]['jbe']) for v in c['inV'] if v['id'] in pv and (v.get('jbe')or 0)>(pv[v['id']].get('jbe')or 0)]),jit=max([1000*(v.get('jit')or 0) for v in c['inA']],default=0)))
    return R
def s(R):
    T=sum(r['dt'] for r in R)/60;m=lambda k:(lambda x:round(st.median(x),1) if x else None)([r[k] for r in R if r[k] is not None])
    q=lambda k:(lambda x:round(x[int(.9*(len(x)-1))]) if x else None)(sorted(r[k] for r in R if r[k] is not None))
    hs=sorted(h or 0 for r in R for h in r['h'])
    return f"видео={m('n'):.0f} замир {sum(r['fz'] for r in R)/T:.0f}/мин {sum(r['fzd'] for r in R)/T:.1f}с/мин выброш.кадров {sum(r['drop'] for r in R)/T:.0f}/мин fps/видео {sum(r['fd'] for r in R)/T/60/max(1,m('n')):.1f} высота {hs[len(hs)//2] if hs else None} звук {m('d')}/{q('d')} цель {m('tg')} видеобуфер {m('vd')} джиттер {m('jit')} дорис {m('co')}% потери {m('loss')}% {m('kb')}кбит/с"
for d in sys.argv[1:]:
    S=[json.loads(l) for l in open(d+'/samples.jsonl')]
    print('##',d.split('/')[-1],open(d+'/cpu.txt').read().strip())
    for w,n in (('b','s1     '),('c','s2     '),('a','учитель')): print('  ',n,s(ser([x for x in S if x['who']==w])))

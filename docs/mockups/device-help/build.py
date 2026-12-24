"""Макет: значки lucide из приложения и шрифт из соседнего макета → один файл index.html."""
import re,glob,subprocess,pathlib
R=pathlib.Path('/root/znat');s=open('src.html').read()
font=re.search(r'@font-face\{.*?\}',open(R/'docs/mockups/lesson-entry/index.html').read(),re.S).group(0)
names=sorted(set(re.findall(r"'(mic|mic-off|video|video-off|settings|message-square|monitor-up|log-out|x|headphones|volume-2|volume-x|hand|check|phone|sliders-horizontal|arrow-left)'",s)))
js="""const l=require('/root/znat/apps/web/node_modules/lucide-react');const S=require('/root/znat/apps/web/node_modules/react-dom/server'),React=require('/root/znat/apps/web/node_modules/react');
for(const n of process.argv.slice(1)){const c=l[n.split('-').map(x=>x[0].toUpperCase()+x.slice(1)).join('')];const h=S.renderToStaticMarkup(React.createElement(c));console.log('<symbol id="'+n+'" viewBox="0 0 24 24">'+h.replace(/^<svg[^>]*>|<\\/svg>$/g,'')+'</symbol>')}"""
ic=subprocess.run(['node','-e',js,*names],capture_output=True,text=True);assert ic.returncode==0,ic.stderr
open('index.html','w').write(s.replace('/*FONT*/',font).replace('<!--ICONS-->',ic.stdout.replace('\n','')))
print(names)

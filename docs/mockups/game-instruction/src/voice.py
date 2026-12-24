# Темп диктора не меняется; после ключевых фраз вставляются паузы. Пишет wav и map.json (секунда оригинала -> секунда готового файла).
import sys,wave,array,json
PAUSES=[(2.70,.8),(7.35,.8),(12.38,.9),(18.62,.6),(24.40,1.0),(30.14,.7),(36.25,.7),(39.23,1.0),(45.44,.8),(47.23,.6)]
w=wave.open(sys.argv[1]);r=w.getframerate();s=array.array('h',w.readframes(w.getnframes()));w.close()
out=array.array('h');pts=[[0,0]];last=0
for at,gap in PAUSES:
    out+=s[int(last*r):int(at*r)]; pts.append([at,len(out)/r]); out+=array.array('h',[0]*int(gap*r)); pts.append([at,len(out)/r]); last=at
out+=s[int(last*r):]; pts.append([len(s)/r,len(out)/r])
o=wave.open(sys.argv[2],'w');o.setnchannels(1);o.setsampwidth(2);o.setframerate(r);o.writeframes(out.tobytes());o.close()
json.dump(pts,open(sys.argv[3],'w'))

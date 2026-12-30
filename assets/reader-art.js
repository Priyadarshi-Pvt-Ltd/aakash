const palette = {ink:'#12141C',gold:'#ffcb83', paper:'#fff2d8'};
const display = 'Fraunces,Georgia,serif', sans = 'Inter,Arial,sans-serif';
const makeLines = (ctx, text, maxWidth) => {
  const segments = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, {granularity:'grapheme'}) : null;
  const lines = [];let line = '';
  for(const part of text.trim().split(/\s+/u)){
    const candidate = line ? line+' '+part : part;
    if (ctx.measureText(candidate).width<=maxWidth) {line = candidate;continue}
    if(line) lines.push(line);
    line = '';
    const chars=segments?Array.from(segments.segment(part),s=>s.segment):Array.from(part);
    for(const char of chars){
      if(line && ctx.measureText(line+char).width>maxWidth){lines.push(line);line=''}
      line+=char;
    }
  }
  if(line)lines.push(line);
  return lines;
};
// Loaded only on demand. All drawing inputs are same-origin artwork or the public field.
export async function assets(coverURL) {
  const cover = new Image();
  cover.src = coverURL;
  const hills = document.getElementById('hills'), bench = document.getElementById('bench');
  await Promise.all([cover.decode(), hills.decode(), bench.decode(),
    ...['500 80px Fraunces', '400 46px Fraunces', 'italic 400 70px Fraunces', '600 34px Inter', '400 34px Inter'].map(font => document.fonts.load(font))]);
  return { cover, hills, bench };
}

export function paint(canvas, art, mode, shape, snippet, { stores, prices }) {
  const tall = shape==='story', H=tall?1920:1350, W=1080;
  const c=canvas.getContext('2d');
  canvas.width=W;canvas.height=H;
  const {gold, paper,ink}=palette;
  const center=W/2, letter=mode==='letter', launch=mode==='launch';
  c.textAlign='center';c.textBaseline='middle';
  function face(size,style='500',family=display){c.font=style+' '+size+'px '+family}
  function txt(value,y,size,color=paper,style='500',family=display,spacing=0,x=center){
    face(size,style,family);c.fillStyle=color;c.letterSpacing=spacing+'px';c.fillText(value,x,y,W-120);c.letterSpacing='0px';
  }
  function rule(y, r=150){
    c.strokeStyle='#dcab66aa';c.lineWidth=1.7;
    for(const k of [-1,1]){c.beginPath();c.moveTo(center+k*23,y);c.lineTo(center+k*r,y);c.stroke()}
    c.save();c.translate(center,y);c.rotate(Math.PI/4);c.fillStyle=gold;c.fillRect(-6,-6,12,12);c.restore()
  }
  function cover(x,y,w){
    const h=w*965/640;
    c.save();c.shadowColor='#0a0714cf';c.shadowBlur=50;c.shadowOffsetY=22;c.shadowOffsetX=6;
    c.fillStyle='#2f241d';c.fillRect(x-w/2-3,y-3,w+12,h+7);c.restore();
    c.fillStyle='#f5d6a2';c.fillRect(x-w/2+5,y+3,w+2,h-3);
    c.drawImage(art.cover,x-w/2,y,w,h);
    const v=c.createLinearGradient(x-w/2,y,x-w/2+w*.07,y);
    v.addColorStop(0,'#fcde9f55');v.addColorStop(.16,'#12090460');v.addColorStop(.44,'#10080a99');v.addColorStop(.7,'#fffbee20');v.addColorStop(1,'#fffbee00');c.fillStyle=v;c.fillRect(x-w/2,y,w*.07,h);
    c.strokeStyle='#ffddac59';c.lineWidth=1.6;c.strokeRect(x-w/2,y,w,h);
  }
  const grad=c.createLinearGradient(0,0,0,H);
  grad.addColorStop(0,'#101422');grad.addColorStop(.54,'#24233a');grad.addColorStop(.81,'#141522');grad.addColorStop(1,'#11131d');c.fillStyle=grad;c.fillRect(0,0,W,H);
  const sceneY=tall?786:481, sceneH=tall?718:550, sceneW=sceneH*3;
  c.save();
  for(const src of ['hills','bench'])c.drawImage(art[src],center-sceneW/2,sceneY,sceneW,sceneH);
  const haze=c.createLinearGradient(0,sceneY-1,0,sceneY+sceneH);
  haze.addColorStop(0,'#232339');haze.addColorStop(.33,'#24233a00');haze.addColorStop(.72,'#14152200');haze.addColorStop(.83,'#141522f7');haze.addColorStop(1,'#141522');
  c.fillStyle=haze;c.fillRect(0,sceneY-1,W,sceneH+2);c.restore();
  let seed=347;
  function noise(){seed=seed*16807%2147483647;return seed/2147483647}
  for(let i=0;i<133;i++){const x=noise()*W,y=noise()*(sceneY+sceneH*.3),r=noise()*1.7+.5; c.fillStyle='rgba(255,222,168,'+(noise()*.5+.12)+')';c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill()}
  const top=tall?232:100;
  if(letter){
    txt('A LETTER TO THE AUTHOR',top,25,gold,'600',sans,5);rule(top+48,123);
    const topEdge=top+97, bottom=tall?1138:752;
    c.save();c.shadowColor='#08081788';c.shadowBlur=34;c.shadowOffsetY=17;c.fillStyle='#fff0d3';c.fillRect(103,topEdge,874,bottom-topEdge);c.restore();
    c.strokeStyle='#c99759';c.lineWidth=1.5;c.strokeRect(120,topEdge+17,840,bottom-topEdge-34);
    txt('Dear Aakash,',topEdge+(tall?106:80),tall?62:53,'#784423','italic 400');
    let lines=[],size=tall?54:46;
    const usable=bottom-topEdge-(tall?287:216);
    for(;size>=31;size--){face(size,'400');lines=makeLines(c,snippet,738);if(lines.length*size*1.28<=usable)break}
    if (size<31 || !lines.length)return false;
    const middle=(topEdge+bottom)/2+10;
    lines.forEach((l,i)=>txt(l,middle+(i-(lines.length-1)/2)*(size*1.28),size,'#242336','400'));
    txt('— A reader',bottom-(tall?87:62),tall?40:35,'#784423','italic 400');
    const foot=tall?1496:1030;
    txt('A Happy Man Who Didn’t Cry',foot,55,paper,'500');txt('AAKASH PRIYADARSHI',foot+70,24,gold,'600',sans,5);
    txt('Read Chapter One free',foot+151,39,paper,'italic 400');
    txt('aakashpriyadarshi.com/book',foot+206,30,gold,'600',sans);
  } else {
    txt(launch?'DEBUT NOVELLA    /    OUT NOW':'FROM MY BOOKSHELF',top,25,gold,'600',sans,5);rule(top+51);
    txt(launch?'A Happy Man':'I just finished',top+(tall?161:133),launch?98:96,paper,'500');
    txt(launch?'Who Didn’t Cry':'reading.',top+(tall?267:229),launch?100:103,gold,'italic 400');
    const w=tall?425:337;
    cover(center,top+(tall?356:302),w);
    const foot=tall?1380:1020;
    if(launch){
      txt('Special launch prices',foot,46,gold,'italic 400');
      txt(prices,foot+74,43,paper,'600',sans);
    }else{
      txt('A Happy Man Who Didn’t Cry',foot,60,paper,'500');
      txt('AAKASH PRIYADARSHI',foot+68,24,gold,'600',sans,5);
    }
    rule(foot+124,186);
    txt('Get your copy on '+stores,foot+181,35,paper,'400',sans);
    txt('aakashpriyadarshi.com/book',foot+241,33,gold,'600',sans);
  }
  return true;
}

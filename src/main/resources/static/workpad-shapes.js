/* Workpad shape reader: turns the sketch's vector strokes into secondary-structure elements
   (helix, strand, loop, domain) so the agent can talk about a hand-drawn fold, not just the OCR text.
   Pure geometry — no DOM, no network. window.WorkpadShapes.classify(items) is the only entry point. */
(function(){
'use strict';

/* ---------- tuning (all in CSS pixels, except the ratios) ---------- */
var MIN_TRAVEL=14,        // a stroke shorter than this is a dot or a slip of the mouse, not a shape
    MIN_POINTS=3,
    CLOSED=0.18,          // end-to-start gap as a share of path length: below this the shape is a blob
    STRAIGHT=1.25,        // path length / chord: at or under this the stroke reads as a line
    BULGE=0.10,           // sideways sag as a share of the chord: more than this and it is a curve
    MIN_ALT=4,            // sign changes of the perpendicular offset needed to call something a coil
    SPACING_CV=0.65,      // how uneven the oscillation may be (standard deviation / mean spacing)
    ROUNDNESS=2.2,        // a closed shape's path may be at most this many box-perimeters long
    ARROW_MAX=46,         // an arrowhead is a short stroke…
    ARROW_SHARE=0.4,      // …and short next to the strand it sits on
    ARROW_GAP=22,         // how close its tip must come to the strand's end
    LABEL_GAP=70,         // a label this near an element's box belongs to it
    WEAK=0.45;            // anything fitting worse than this is reported as unknown

var GREEK={helix:'\u03b1',strand:'\u03b2'};
var PLURAL={helix:['helix','helices'],strand:['strand','strands'],loop:['loop','loops'],
            domain:['domain','domains'],arrow:['arrow','arrows'],unknown:['unknown shape','unknown shapes']};

/* ---------- small helpers ---------- */
function clamp(v,a,b){return v<a?a:v>b?b:v}
function dist(a,b){var dx=a[0]-b[0],dy=a[1]-b[1];return Math.sqrt(dx*dx+dy*dy)}
function num(v){return typeof v==='number'&&isFinite(v)}
function cleanPoints(p){
  // keep well-formed points only, and drop ones that repeat the previous position
  var out=[],i,q;
  if(!p||!p.length)return out;
  for(i=0;i<p.length;i++){
    q=p[i];if(!q||q.length<2||!num(+q[0])||!num(+q[1]))continue;
    q=[+q[0],+q[1]];
    if(out.length&&dist(out[out.length-1],q)<0.5)continue;
    out.push(q);
  }
  return out;
}

/* Measure one stroke: box, path length, principal axis, and how the ink swings around that axis. */
function measure(pts){
  var n=pts.length,i,len=0,x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity,mx=0,my=0;
  for(i=0;i<n;i++){
    if(i)len+=dist(pts[i-1],pts[i]);
    x0=Math.min(x0,pts[i][0]);y0=Math.min(y0,pts[i][1]);
    x1=Math.max(x1,pts[i][0]);y1=Math.max(y1,pts[i][1]);
    mx+=pts[i][0];my+=pts[i][1];
  }
  mx/=n;my/=n;
  // principal axis by 2x2 PCA; falls back to the chord when the ink is a near-perfect line
  var sxx=0,sxy=0,syy=0,dx,dy;
  for(i=0;i<n;i++){dx=pts[i][0]-mx;dy=pts[i][1]-my;sxx+=dx*dx;sxy+=dx*dy;syy+=dy*dy}
  var th=0.5*Math.atan2(2*sxy,sxx-syy),ux=Math.cos(th),uy=Math.sin(th);
  if(!isFinite(ux)||!isFinite(uy)||(sxx+syy)<1e-6){
    var chord=dist(pts[0],pts[n-1])||1;ux=(pts[n-1][0]-pts[0][0])/chord;uy=(pts[n-1][1]-pts[0][1])/chord;
  }
  // along-axis (t) and perpendicular (s) coordinates
  var t=[],s=[],maxAbs=0,tMin=Infinity,tMax=-Infinity;
  for(i=0;i<n;i++){
    dx=pts[i][0]-mx;dy=pts[i][1]-my;
    var ti=dx*ux+dy*uy,si=-dx*uy+dy*ux;
    t.push(ti);s.push(si);
    if(Math.abs(si)>maxAbs)maxAbs=Math.abs(si);
    if(ti<tMin)tMin=ti;if(ti>tMax)tMax=ti;
  }
  // count alternations of s with a dead zone, so hand tremor does not read as a coil
  var dead=Math.max(2,0.22*maxAbs),sign=0,alt=0,cross=[];
  for(i=0;i<n;i++){
    var cur=s[i]>dead?1:s[i]<-dead?-1:0;
    if(!cur)continue;
    if(sign&&cur!==sign){alt++;cross.push(t[i])}
    sign=cur;
  }
  // evenness of the swing: spread of the gaps between sign changes
  var cv=1;
  if(cross.length>1){
    var gaps=[],sum=0,j;
    for(j=1;j<cross.length;j++){var g=Math.abs(cross[j]-cross[j-1]);gaps.push(g);sum+=g}
    var mean=sum/gaps.length,v=0;
    for(j=0;j<gaps.length;j++)v+=(gaps[j]-mean)*(gaps[j]-mean);
    cv=mean>0?Math.sqrt(v/gaps.length)/mean:1;
  }
  var chord2=dist(pts[0],pts[n-1]);
  return {
    pts:pts,len:len,bbox:{x:x0,y:y0,w:x1-x0,h:y1-y0},center:{x:(x0+x1)/2,y:(y0+y1)/2},
    chord:chord2,straightness:chord2>1?len/chord2:Infinity,closure:len>0?chord2/len:1,
    axis:tMax-tMin,amp:maxAbs,alt:alt,cv:cv,
    dir0:n>1?[pts[1][0]-pts[0][0],pts[1][1]-pts[0][1]]:[1,0],
    dirEnd:n>1?[pts[n-1][0]-pts[n-2][0],pts[n-1][1]-pts[n-2][1]]:[1,0]
  };
}

/* Does the stroke turn sharply near its own end? That is a strand that draws its own arrowhead. */
function selfArrow(m){
  var p=m.pts,n=p.length;if(n<6)return false;
  var tail=0,i=n-1;
  while(i>0&&tail<Math.min(ARROW_MAX,m.len*0.3)){tail+=dist(p[i-1],p[i]);i--}
  if(i<2||tail<6)return false;
  var a=[p[i][0]-p[0][0],p[i][1]-p[0][1]],b=[p[n-1][0]-p[i][0],p[n-1][1]-p[i][1]];
  var la=Math.sqrt(a[0]*a[0]+a[1]*a[1]),lb=Math.sqrt(b[0]*b[0]+b[1]*b[1]);
  if(la<10||lb<5)return false;
  var cos=(a[0]*b[0]+a[1]*b[1])/(la*lb);
  return cos<0.55;// roughly a 57 degree kink or sharper
}

/* Classify one measured stroke. Order matters: closed first, then coiled, then straight. */
function kindOf(m){
  // a blob's ink stays close to the outline of its own box; a scribble wanders far past it
  var perim=2*(m.bbox.w+m.bbox.h);
  if(m.closure<CLOSED&&m.len>60){
    if(perim>0&&m.len>perim*ROUNDNESS)return {kind:'unknown',confidence:0.25};
    return {kind:'domain',confidence:clamp(1-m.closure/CLOSED*0.55,0.5,0.96)};
  }
  if(m.alt>=MIN_ALT&&m.cv<SPACING_CV&&m.amp>3&&m.axis>20&&m.amp<m.axis*0.9){
    var reg=1-clamp(m.cv/SPACING_CV,0,1)*0.35,depth=clamp(m.alt/8,0.5,1);
    return {kind:'helix',confidence:clamp(0.55+0.45*reg*depth,0.5,0.97)};
  }
  var bulge=m.chord>1?m.amp/m.chord:1;
  if(m.straightness<=STRAIGHT&&bulge<=BULGE)
    return {kind:'strand',confidence:clamp(1-(m.straightness-1)/(STRAIGHT-1)*0.4-bulge/BULGE*0.2,0.5,0.98)};
  if(m.straightness<4&&m.alt<=2)
    return {kind:'loop',confidence:clamp(0.9-Math.abs(m.straightness-1.6)*0.18,0.42,0.9)};
  return {kind:'unknown',confidence:0.25};
}

/* Reading order: left to right within a row, rows top to bottom. */
function readingOrder(list){
  if(!list.length)return list;
  var hs=list.map(function(e){return e.bbox.h}).sort(function(a,b){return a-b});
  var med=hs[Math.floor(hs.length/2)]||0,tol=Math.max(20,med*0.5);
  var byY=list.slice().sort(function(a,b){return a.center.y-b.center.y}),rows=[],i;
  for(i=0;i<byY.length;i++){
    var row=rows[rows.length-1];
    if(row&&Math.abs(byY[i].center.y-row.y)<=tol)row.items.push(byY[i]);
    else rows.push({y:byY[i].center.y,items:[byY[i]]});
  }
  var out=[];
  for(i=0;i<rows.length;i++){
    rows[i].items.sort(function(a,b){return a.center.x-b.center.x});
    out=out.concat(rows[i].items);
  }
  return out;
}

function plural(kind,n){var p=PLURAL[kind];return n+' '+(n===1?p[0]:p[1])}

/* distance from a point to a box (0 inside) */
function boxGap(b,x,y){
  var dx=Math.max(b.x-x,0,x-(b.x+b.w)),dy=Math.max(b.y-y,0,y-(b.y+b.h));
  return Math.sqrt(dx*dx+dy*dy);
}

function classify(items){
  var counts={helix:0,strand:0,loop:0,domain:0,arrow:0,unknown:0},notes=[];
  var empty={elements:[],counts:counts,topology:'',topologyPlain:'',summary:'',notes:notes};
  if(!items||!items.length||typeof items.length!=='number')return empty;

  /* 1. measure every drawn stroke, skipping eraser marks and noise */
  var raw=[],labels=[],i,it,noise=0;
  for(i=0;i<items.length;i++){
    it=items[i];if(!it||typeof it!=='object')continue;
    if(it.type==='label'&&typeof it.text==='string'&&num(+it.x)&&num(+it.y)){
      labels.push({text:it.text,x:+it.x,y:+it.y});continue;
    }
    if(it.type!=='stroke'||it.tool==='eraser')continue;
    var pts=cleanPoints(it.points);
    if(pts.length<MIN_POINTS){if(pts.length)noise++;continue}
    var m=measure(pts);
    if(m.len<MIN_TRAVEL){noise++;continue}
    raw.push({index:i,m:m});
  }
  if(noise)notes.push(noise+' tiny mark'+(noise===1?'':'s')+' ignored as noise.');
  if(!raw.length){
    if(!notes.length)notes.push('No strokes long enough to read as a structure.');
    return {elements:[],counts:counts,topology:'',topologyPlain:'',summary:'',notes:notes};
  }

  /* 2. first pass: a kind per stroke */
  var cand=[];
  for(i=0;i<raw.length;i++){
    var k=kindOf(raw[i].m);
    cand.push({index:raw[i].index,m:raw[i].m,kind:k.kind,confidence:k.confidence,arrow:selfArrow(raw[i].m)});
  }

  /* 3. fold loose arrowheads into the strand they point at */
  var merged={};
  for(i=0;i<cand.length;i++){
    var a=cand[i];
    if(a.m.len>ARROW_MAX||a.kind==='domain'||a.kind==='helix')continue;
    var best=null,bestGap=ARROW_GAP;
    for(var j=0;j<cand.length;j++){
      var b=cand[j];
      if(j===i||merged[j]||b.kind!=='strand'||a.m.len>b.m.len*ARROW_SHARE)continue;
      var e=b.m.pts[b.m.pts.length-1],s0=b.m.pts[0],
          g=Math.min(dist(a.m.pts[0],e),dist(a.m.pts[a.m.pts.length-1],e),
                     dist(a.m.pts[0],s0),dist(a.m.pts[a.m.pts.length-1],s0));
      if(g<bestGap){bestGap=g;best=b}
    }
    if(best){merged[i]=true;best.arrow=true;best.confidence=clamp(best.confidence+0.05,0,0.99)}
    else if(a.kind==='unknown'&&a.m.len>=MIN_TRAVEL){a.kind='arrow';a.confidence=0.5}
  }

  /* 4. build the elements, demoting weak fits to unknown */
  var elements=[],weak=0;
  for(i=0;i<cand.length;i++){
    if(merged[i])continue;
    var c=cand[i],kind=c.kind,conf=c.confidence;
    if(kind==='strand'&&c.arrow)conf=clamp(conf+0.02,0,0.99);
    if(conf<WEAK&&kind!=='unknown'){kind='unknown';weak++}
    counts[kind]=(counts[kind]||0)+1;
    elements.push({kind:kind,index:c.index,confidence:Math.round(conf*100)/100,
      bbox:{x:Math.round(c.m.bbox.x),y:Math.round(c.m.bbox.y),w:Math.round(c.m.bbox.w),h:Math.round(c.m.bbox.h)},
      center:{x:Math.round(c.m.center.x),y:Math.round(c.m.center.y)},
      length:Math.round(c.m.len),label:null});
  }
  if(weak)notes.push(weak+' stroke'+(weak===1?'':'s')+' fit no structure well and are reported as unknown.');

  /* 5. a nearby label rides along with its element */
  for(i=0;i<labels.length;i++){
    var L=labels[i],pick=null,gap=LABEL_GAP;
    for(var e2=0;e2<elements.length;e2++){
      if(elements[e2].label)continue;
      var g2=boxGap(elements[e2].bbox,L.x,L.y);
      if(g2<gap){gap=g2;pick=elements[e2]}
    }
    if(pick)pick.label=L.text;
  }

  /* 6. reading order gives the N-to-C topology; loops and blobs stay out of the Greek string */
  var ordered=readingOrder(elements),greek=[],plain=[];
  for(i=0;i<ordered.length;i++){
    var g3=GREEK[ordered[i].kind];
    if(g3){greek.push(g3);plain.push(ordered[i].kind)}
  }

  /* 7. plain-English summary */
  var parts=[],order=['helix','strand','loop','domain','arrow'];
  for(i=0;i<order.length;i++)if(counts[order[i]])parts.push(plural(order[i],counts[order[i]]));
  if(counts.unknown&&parts.length)parts.push(plural('unknown',counts.unknown));
  if(!counts.helix&&!counts.strand&&counts.unknown)notes.push('Nothing in the sketch reads as a helix or strand yet.');

  return {
    elements:ordered,counts:counts,
    topology:greek.join('-'),topologyPlain:plain.join('-'),
    summary:parts.length?parts.join(', '):'',
    notes:notes
  };
}

window.WorkpadShapes={classify:classify};
})();

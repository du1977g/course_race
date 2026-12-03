(function(exports){
'use strict';

const startLineY=.87,startLineLeft=.445,startLineRight=.555;
const gridSize=34,gridMeters=50;
const hullOutline=[[0,-12],[7,8],[0,5],[-7,8]];
const boatDotRadius=2;
const hullStrokeWidth=1.2;
const leftCourseEdge=.05,rightCourseEdge=.95;
function limit(value,min,max){
return Math.max(min,Math.min(max,value));
}
const markRadius=6;
const onlineCourse={width:640,height:480};
const closeHauledAngle=55,downwindAngle=30,downwindSpeedMultiplier=1.5,approachProgress=.9,starboardSeconds=2;
function createRace(){
const boats=[{name:'YELLOW',color:'#f5d328',sail:'JPN 07',y:startLineY,side:1,dist:0,human:true},{name:'BLUE',color:'#529dff',sail:'USA 21',y:startLineY,side:1,dist:0},{name:'VIOLET',color:'#bd9cff',sail:'NZL 03',y:startLineY,side:1,dist:0},{name:'ORANGE',color:'#f49332',sail:'AUS 14',y:startLineY,side:1,dist:0},{name:'GREEN',color:'#47b963',sail:'AUS 26',y:startLineY,side:1,dist:0}];
let t=0,wind=0,windFrom=0,windTarget=0,windStart=0,windDuration=6,speed=12;
const cpuTactics={
YELLOW:{windDelay:1.5,activeFirstHalf:true,offset:-.12,mergeAt:.48,laneWidth:.065,activeCooldown:3},
BLUE:{windDelay:.55,activeFirstHalf:true,offset:0,mergeAt:.50,laneWidth:.055,activeCooldown:2.5},
ORANGE:{windDelay:.55,activeFirstHalf:false,offset:.26,mergeAt:.46,laneWidth:.075,activeCooldown:2.5},
VIOLET:{windDelay:3.25,activeFirstHalf:true,offset:-.26,mergeAt:.43,laneWidth:.075,activeCooldown:3.5},
GREEN:{windDelay:3.25,activeFirstHalf:false,offset:.38,mergeAt:.46,laneWidth:.10,activeCooldown:3.5,followStartTack:true}
};
let windSpeedPhase=0,windSpeedRate=.16;
function windRandom(){const value=new Uint32Array(1);globalThis.crypto.getRandomValues(value);return value[0]/4294967296;}
const markApproach={left:.5,right:.54125,y:.16};
const markLeftAutoStartY=.20,markRightAutoStartY=.18;
const hullLength=hullOutline[1][1]-hullOutline[0][1];
const markTransferClearance=markRadius+hullLength/2;
const markLaylineMargin=5*Math.PI/180,markLaylineTolerance=4*Math.PI/180;
function randomizeCourse(aspect){const reach=(startLineY-markApproach.y)*Math.tan((closeHauledAngle-30)*Math.PI/180)*aspect;const minimum=Math.max(.3,.54-reach+.015-.04125),maximum=Math.min(.7,.48+reach-.015);markApproach.left=minimum<=maximum?minimum+Math.random()*(maximum-minimum):(.48+.54-.04125)/2;markApproach.right=markApproach.left+.04125;}
function resetWindSequence(aspect){randomizeCourse(aspect);wind=windRandom()*60-30;windFrom=wind;windTarget=windRandom()*60-30;windStart=0;windDuration=4+windRandom()*5;windSpeedPhase=windRandom()*Math.PI*2;windSpeedRate=.12+windRandom()*.1;}
function updateWind(){const seconds=t;if(seconds>=windStart+windDuration){windFrom=wind;windTarget=windRandom()*60-30;windStart=seconds;windDuration=4+windRandom()*5}const p=Math.max(0,Math.min(1,(seconds-windStart)/windDuration)),smooth=p*p*(3-2*p);wind=windFrom+(windTarget-windFrom)*smooth;speed=11.5+1.3*Math.sin(seconds*windSpeedRate+windSpeedPhase)+.4*Math.sin(seconds*.55+windSpeedPhase);}
function courseProgress(boat){
if(boat.leg==='downwind')return startLineY-markApproach.y+boat.y-markApproach.y;
return startLineY-boat.y;
}
function rankedBoats(){return [...boats].sort((a,b)=>(a.finishAt??Infinity)-(b.finishAt??Infinity)||Number(raceEnded(a))-Number(raceEnded(b))||courseProgress(b)-courseProgress(a));}
function cpuCourseTarget(boat,aspect){
const tactics=cpuTactics[boat.name];
const progress=limit((startLineY-boat.y)/(startLineY-markApproach.y),0,1);
const spread=Math.min(limit(progress/.20,0,1),limit((.80-progress)/(.80-tactics.mergeAt),0,1));
const direction=tactics.followStartTack?-boat.startTack:1;
const x=limit(markApproach.left+.02+direction*tactics.offset*aspect*spread,.12,.88);
return {x,y:Math.max(markApproach.y,boat.y-.14),progress};
}
function sailingHeading(boat,side=boat.side){
const bearing=boat.leg==='downwind'?wind+180+side*downwindAngle:wind-side*closeHauledAngle;
return bearing*Math.PI/180;
}
function beginTurn(boat){
if(boat.turning||boat.finishAt!=null)return false;
boat.turnFrom=boat.heading??sailingHeading(boat);
boat.side*=-1;boat.turnElapsed=0;boat.turning=true;
return true;
}
function advanceTurn(boat,dt){
boat.turnElapsed=Math.min(1,boat.turnElapsed+dt);
const target=sailingHeading(boat);
const difference=Math.atan2(Math.sin(target-boat.turnFrom),Math.cos(target-boat.turnFrom));
boat.heading=boat.turnFrom+difference*boat.turnElapsed;
if(boat.leg==='downwind'){
const center=(wind+180)*Math.PI/180,limit=downwindAngle*Math.PI/180;
const offset=Math.atan2(Math.sin(boat.heading-center),Math.cos(boat.heading-center));
boat.heading=center+Math.max(-limit,Math.min(limit,offset));
}
if(boat.turnElapsed>=1-1e-9){boat.turning=false;boat.heading=target;}
}
function interceptAt(boat,heading,y,aspect){
return boat.x+Math.tan(heading)*(boat.y-y)*aspect;
}
function approachBearing(boat,heading,aspect,y,left,right){
const downwind=boat.leg==='downwind';
const projected=interceptAt(boat,heading,y,aspect);
if(projected>=left&&projected<=right)return null;
const target=(left+right)/2;
const dy=boat.y-y;
const dx=(target-boat.x)/aspect;
const center=wind+(downwind?180:0);
const desired=((Math.atan2(dx,dy)*180/Math.PI-center+900)%360)-180;
let best=null;
for(const side of [boat.side,-boat.side]){
const sign=downwind?side:-side;
const forwardLimit=90-sign*wind;
const maximum=downwind?Math.min(90,forwardLimit-.1):forwardLimit;
const offset=limit(desired*sign,downwind?downwindAngle:closeHauledAngle,maximum);
const angle=(center+sign*offset)*Math.PI/180;
const forward=Math.cos(angle)*Math.sign(dy);
const miss=forward>1e-8?Math.abs(interceptAt(boat,angle,y,aspect)-target):Infinity;
if(best===null||miss<best.miss)best={angle,side,miss};
}
return best;
}
function applyApproach(boat,approach){
if(approach.side!==boat.side){
// Switch at the edge of the allowed sailing angles during automatic steering.
boat.side=approach.side;
boat.turning=false;
}
return approach.angle;
}
function shouldCpuTack(boat,heading,aspect,target,tactics,active){
const intercept=interceptAt(boat,heading,target.y,aspect);
const opposite=interceptAt(boat,sailingHeading(boat,-boat.side),target.y,aspect);
const approachGain=Math.abs(intercept-target.x)-Math.abs(opposite-target.x);
const outward=boat.side*(target.x-boat.x);
const laneWidth=tactics.laneWidth*aspect;
if(tactics.followStartTack&&target.progress<.20)return false;
if(outward>laneWidth&&approachGain>0)return true;
const windTack=boat.windTackFor+1e-9>=tactics.windDelay&&outward>-laneWidth;
return windTack||approachGain>(active ? .025 : .18)*aspect;
}
function steerBoat(boat,dt,aspect){
if(boat.finishAt!=null||boat.missedFinish||boat.retired||boat.markRoute)return;
const onFinishApproach=boat.leg==='downwind'&&t>=boat.jibeAvailableAt&&
  boat.y>=markApproach.y+(startLineY-markApproach.y)*approachProgress;
if(boat.turning){
const projected=interceptAt(boat,boat.heading,startLineY,aspect);
if(!onFinishApproach||(projected>=startLineLeft&&projected<=startLineRight)){
advanceTurn(boat,dt);
return boat.heading;
}
boat.turning=false;
}
if(boat.leg==='downwind'){
let heading=sailingHeading(boat);
boat.finishAssist=false;
if(boat.y<markApproach.y){
const clearance=markRadius+boatDotRadius+1;
boat.heading=Math.PI+Math.atan2(clearance,hullLength/2);
return boat.heading;
}
if(t<boat.jibeAvailableAt){
const center=(wind+180)*Math.PI/180;
const desired=Math.atan2(((startLineLeft+startLineRight)/2-boat.x)/aspect,boat.y-startLineY);
const offset=Math.atan2(Math.sin(desired-center),Math.cos(desired-center));
boat.heading=center+limit(offset,0,downwindAngle*Math.PI/180);
return boat.heading;
}
if(onFinishApproach){
const approach=approachBearing(boat,heading,aspect,startLineY,startLineLeft,startLineRight);
if(approach){
boat.finishAssist=true;
heading=applyApproach(boat,approach);
}
}else if(!boat.human&&t>=boat.jibeAvailableAt){
const target=(startLineLeft+startLineRight)/2;
const projected=interceptAt(boat,heading,startLineY,aspect);
const opposite=interceptAt(boat,sailingHeading(boat,-boat.side),startLineY,aspect);
if(Math.abs(opposite-target)+.012<Math.abs(projected-target)&&beginTurn(boat)){
advanceTurn(boat,dt);
return boat.heading;
}
}
boat.heading=heading;
return heading;
}
const heading=sailingHeading(boat);
if(!boat.trail)boat.trail=[{x:boat.x,y:boat.y}];
let bearing=heading;
if(!boat.human){
const tactics=cpuTactics[boat.name],target=cpuCourseTarget(boat,aspect);
const active=(target.progress<.5)===tactics.activeFirstHalf;
boat.tackCooldown=Math.max(0,boat.tackCooldown-dt);
boat.windTackFor=wind*boat.side<-8?boat.windTackFor+dt:0;
if(boat.tackCooldown===0&&shouldCpuTack(boat,heading,aspect,target,tactics,active)&&beginTurn(boat)){
boat.tackCooldown=active?tactics.activeCooldown:8;
boat.windTackFor=0;
}
if(boat.turning){advanceTurn(boat,dt);return boat.heading;}
const desired=Math.atan2((target.x-boat.x)/aspect,boat.y-target.y);
const relative=((desired*180/Math.PI-wind+540)%360)-180;
if(Math.abs(relative)>=closeHauledAngle&&Math.sign(relative)===-boat.side)bearing=desired;
}
boat.heading=bearing;
return bearing;
}
function portSpeedFactor(port,motions,width,height){
const {boat,vx,vy}=port;
const lookahead=4,slowdownWindow=.10,crossingGap=.10;
let factor=1;
for(const starboard of motions){
const other=starboard.boat;
if(other.side!==1||other.leg!=='upwind'||other.y<markApproach.y||starboard.heading===undefined)continue;
const determinant=vx*starboard.vy-vy*starboard.vx;
if(Math.abs(determinant)<1e-8)continue;
const dx=(other.x-boat.x)*width,dy=(other.y-boat.y)*height;
const portTime=(dx*starboard.vy-dy*starboard.vx)/determinant;
const starboardTime=(dx*vy-dy*vx)/determinant;
const yieldUntil=starboardTime+crossingGap;
if(portTime<0||portTime>slowdownWindow||starboardTime>lookahead||yieldUntil<=portTime)continue;
if(boat.y+vy*portTime/height<markApproach.y)continue;
other.starboardCall=true;
// Keep the port course and time its center to cross just after starboard.
factor=Math.min(factor,portTime/yieldUntil);
}
return factor;
}
function updateDisplayHeading(boat,previous,dt){
const nearMark=Boolean(boat.markRoute)||
  (boat.leg==='downwind'&&t<boat.jibeAvailableAt);
if((!nearMark&&boat.displayHeading==null)||previous==null||boat.heading==null){
boat.displayHeading=null;
return;
}
const delta=Math.atan2(Math.sin(boat.heading-previous),Math.cos(boat.heading-previous));
const step=Math.PI*dt;
boat.displayHeading=Math.abs(delta)<=step&&!nearMark?null:previous+limit(delta,-step,step);
}
function markApproachCourse(boat,dx,dy){
const windBearing=wind*Math.PI/180;
const closeHauled=closeHauledAngle*Math.PI/180;
const heading=Math.atan2(dx,dy);
const relative=Math.atan2(Math.sin(heading-windBearing),Math.cos(heading-windBearing));
const distance=Math.hypot(dx,dy);
if(distance===0)return {heading:sailingHeading(boat,1),remaining:0,side:1};
const margin=boat.side===1||boat.markRoute==='final'?0:markLaylineMargin;
if(relative<=-closeHauled-margin+1e-12){
return {heading,remaining:distance,side:1};
}
if(boat.side===1&&relative<=-closeHauled+markLaylineTolerance){
// Hold starboard through a small header before committing to a corrective tack.
return {heading:sailingHeading(boat,1),remaining:Infinity,side:1};
}

// Give the final starboard leg room for a wind shift.
const layline=sailingHeading(boat,1)-markLaylineMargin;
const port=sailingHeading(boat,-1);
const finalLeg=Math.min(distance,markRadius);
if(relative>=closeHauled){
const tackX=dx-Math.sin(layline)*finalLeg;
const tackY=dy-Math.cos(layline)*finalLeg;
const tackHeading=Math.atan2(tackX,tackY);
const tackRelative=Math.atan2(Math.sin(tackHeading-windBearing),Math.cos(tackHeading-windBearing));
if(tackRelative>=closeHauled){
return {heading:tackHeading,remaining:Math.hypot(tackX,tackY),side:-1};
}
}
return {
heading:port,
remaining:Math.max(0,(dx*Math.cos(layline)-dy*Math.sin(layline))/Math.sin(port-layline)),
side:-1
};
}
function advanceMarkRoute(boat,distance,width,height){
const markX=markApproach.left*width,markY=markApproach.y*height;
const waypointY=markY-hullLength/2;
const x=boat.x*width,y=boat.y*height;
let heading,remaining,side=boat.side;
if(boat.markRoute==='below'){
heading=Math.PI;
remaining=Math.max(0,markY+markTransferClearance-y);
}else if(boat.markRoute==='right'){
heading=Math.PI/2;
side=-1;
remaining=markX+markTransferClearance-x;
}else{
({heading,remaining,side}=markApproachCourse(boat,markX-x,y-waypointY));
}
const travel=Math.min(distance,Math.max(0,remaining));
boat.x=(x+Math.sin(heading)*travel)/width;
boat.y=(y-Math.cos(heading)*travel)/height;
boat.heading=heading;
boat.side=side;
if(travel>=remaining){
if(boat.markRoute==='below'){
boat.y=Math.max(y,markY+markTransferClearance)/height;
boat.markRoute='right';
}else if(boat.markRoute==='right'){
boat.x=(markX+markTransferClearance)/width;
boat.markRoute='approach';
}else if(side===-1){
// The planned tack point was reached. Commit to the final leg if it is still sailable.
boat.markRoute='final';
}else if(side===1){
boat.x=markApproach.left;
boat.y=waypointY/height;
boat.markRoute=null;
boat.leg='downwind';
boat.jibeAvailableAt=t+starboardSeconds;
}
}
boat.trail.push({x:boat.x,y:boat.y});
}
function markAutoEntry(previousX,previousY,nextX,nextY){
if(nextY>=previousY||nextY>markLeftAutoStartY)return null;
const dx=nextX-previousX,dy=previousY-nextY;
const leftHeight=Math.max(0,(previousY-markLeftAutoStartY)/dy);
const rightHeight=Math.max(0,(previousY-markRightAutoStartY)/dy);
let leftEntry=Infinity;
if(previousX+dx*leftHeight<markApproach.left){
leftEntry=leftHeight;
}else if(nextX<markApproach.left){
leftEntry=(markApproach.left-previousX)/dx;
}
const fraction=Math.min(leftEntry,rightHeight);
if(fraction>1)return null;
return {
x:limit(previousX+dx*fraction,leftCourseEdge,rightCourseEdge),
y:previousY-dy*fraction,
route:leftEntry<=rightHeight?'below':'approach'
};
}
function moveBoat(boat,heading,velocity,dt,aspect){
if(velocity===0||dt===0)return;
const previousX=boat.x,previousY=boat.y;
const nextX=previousX+Math.sin(heading)*velocity*aspect*dt;
boat.x=Math.max(leftCourseEdge,Math.min(rightCourseEdge,nextX));
boat.y-=Math.cos(heading)*velocity*dt;
const entry=boat.leg==='upwind'?markAutoEntry(previousX,previousY,nextX,boat.y):null;
if(entry){
boat.x=entry.x;
boat.y=entry.y;
boat.markRoute=entry.route;
boat.turning=false;
}else if(boat.leg==='downwind'&&previousY<startLineY&&boat.y>=startLineY){
const fraction=(startLineY-previousY)/(boat.y-previousY);
const crossingX=previousX+(boat.x-previousX)*fraction;
if(crossingX>=startLineLeft&&crossingX<=startLineRight){
boat.finishAt=t-dt+fraction*dt;
}else{
boat.missedFinish=true;
}
boat.x=crossingX;
boat.y=startLineY;
}else if(boat.leg==='upwind'&&((nextX<=leftCourseEdge&&nextX<previousX)||(nextX>=rightCourseEdge&&nextX>previousX))){
beginTurn(boat);
}
boat.trail.push({x:boat.x,y:boat.y});
}
function advanceFleet(dt,width,height){
if(!width||!height)return;
const aspect=height/width;
const velocity=.0167*(speed/12);
const motions=boats.map(boat=>{
const previousHeading=boat.displayHeading??boat.heading??sailingHeading(boat);
const heading=steerBoat(boat,dt,aspect);
const boatVelocity=boat.leg==='downwind'?velocity*downwindSpeedMultiplier:velocity;
const pixelsPerSecond=heading===undefined?0:boatVelocity*height;
return {boat,previousHeading,heading,boatVelocity,vx:pixelsPerSecond*Math.sin(heading??0),vy:-pixelsPerSecond*Math.cos(heading??0)};
});
boats.forEach(boat=>{boat.starboardCall=false;});
const speedFactors=motions.map(motion=>{
if(motion.heading!==undefined&&motion.boat.side===-1&&motion.boat.leg==='upwind'&&motion.boat.y>=markApproach.y){
return portSpeedFactor(motion,motions,width,height);
}
return 1;
});
motions.forEach(({boat,previousHeading,heading,boatVelocity},index)=>{
if(raceEnded(boat))return;
if(boat.markRoute){
advanceMarkRoute(boat,velocity*dt*height,width,height);
}else if(heading!==undefined){
boat.heading=heading;
moveBoat(boat,heading,boatVelocity*speedFactors[index],dt,aspect);
}
updateDisplayHeading(boat,previousHeading,dt);
});
}
function raceEnded(boat){return boat.finishAt!=null||boat.missedFinish||boat.retired;}
function randomizeStartPositions(){
  const positions=[.46,.48,.50,.52,.54];
  for(let i=positions.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));
    [positions[i],positions[j]]=[positions[j],positions[i]];
  }
  boats.forEach((boat,i)=>{boat.x=positions[i];});
}
function resetBoats(){
t=0;
boats.forEach(b=>{b.y=startLineY;b.trail=[{x:b.x,y:b.y}];b.dist=0;b.finishAt=null;b.missedFinish=false;b.retired=false;b.starboardCall=false;b.markRoute=null;b.displayHeading=null;b.finishAssist=false;b.jibeAvailableAt=0;b.leg='upwind';b.heading=null;b.turning=false;b.turnElapsed=0;b.side=1;b.startTack=1;b.tackCooldown=0;b.windTackFor=0;});
}

function prepare(aspect){
resetBoats();
boats.forEach(boat=>{
boat.side=boat.human?1:(windRandom()<.5?1:-1);
boat.startTack=boat.side;
});
resetWindSequence(aspect);
updateWind();
}
function step(time,dt,width,height){
t=time;
updateWind();
advanceFleet(dt,width,height);
}
function maneuverBlocked(boat){
return raceEnded(boat)||boat.turning||Boolean(boat.markRoute)||boat.finishAssist||
  (boat.leg==='downwind'&&(t<boat.jibeAvailableAt||boat.y<markApproach.y));
}
return {boats,markApproach,rankedBoats,raceEnded,prepare,step,randomizeStartPositions,
  maneuverBlocked,maneuver(boat){return !maneuverBlocked(boat)&&beginTurn(boat);},
  get time(){return t;},get wind(){return wind;},get speed(){return speed;},
  setViewState(state){t=state.time;wind=state.wind;speed=state.speed;}
};
}
Object.assign(exports,{createRace,onlineCourse,startLineY,startLineLeft,startLineRight,
  gridSize,gridMeters,hullOutline,boatDotRadius,hullStrokeWidth,closeHauledAngle,
  markRadius,limit});
})(typeof module==='object'?module.exports:(globalThis.CourseRace={}));

import { describe,it,expect } from 'vitest';
import { readScenes, resolveSceneAnchors, applySceneAnchors } from './scene-anchors.js';

const base = '<html><body><div id="root" data-duration="4"><section id="scene-a" class="clip" data-start="0" data-duration="2"></section><section id="scene-b" class="clip" data-start="2" data-duration="2"></section></div></body></html>';
const words = [{id:'word-1',text:'salut',start:1,end:1.5}];
const anchor = {sceneId:'scene-b',sceneEdge:'start',wordId:'word-1',wordEdge:'end',occurrence:0,lastTime:2};
describe('scene anchors',()=>{
  it('recomputes a scene start when pauses are inserted',()=>{
    const clips=[{type:'silence',duration:1},{type:'source',start:0,end:3,volume:1}];
    const result=resolveSceneAnchors(readScenes(base),[anchor],words,clips);
    expect(result.anchors[0]).toMatchObject({lastTime:2.5,unresolved:false});
    const html=applySceneAnchors(base,readScenes(base),result.scenes);
    expect(html).toContain('id="scene-b" class="clip" data-start="2.5" data-duration="1.5"');
  });
  it('retains the last known time when a referenced word is cut',()=>{
    const result=resolveSceneAnchors(readScenes(base),[anchor],words,[{type:'source',start:2,end:3,volume:1}]);
    expect(result.anchors[0]).toMatchObject({lastTime:2,unresolved:true});
    expect(result.scenes[1].start).toBe(2);
  });
  it('rejects invalid or duplicate anchors and impossible scene boundaries',()=>{
    const clips=[{type:'source',start:0,end:3,volume:1}];
    expect(()=>resolveSceneAnchors(readScenes(base),[anchor,anchor],words,clips)).toThrow();
    expect(()=>resolveSceneAnchors(readScenes(base),[{...anchor,sceneEdge:'end',wordEdge:'start'}],words,clips)).toThrow();
  });
  it('moves only single-scene direct tweens; mixed or unknown targets remain unchanged',()=>{
    const original=readScenes(base), next=resolveSceneAnchors(original,[anchor],words,[{type:'silence',duration:1},{type:'source',start:0,end:3,volume:1}]);
    const html=applySceneAnchors(base,original,next.scenes), script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
    const node = id => ({closest:()=>({id})});
    const tween = (targets,start) => ({targets:()=>targets,startTime(value){if(value!==undefined) start=value;return start;}});
    const single=tween([node('scene-b')],2.2),mixed=tween([node('scene-a'),node('scene-b')],2.3),unknown=tween([{}],2.4);
    const window={__timelines:{root:{getChildren:()=>[single,mixed,unknown]}}};
    const document={querySelector:()=>({getAttribute:()=> 'root'})};
    new Function('window','document',script)(window,document);
    expect(single.startTime()).toBeCloseTo(2.7); expect(mixed.startTime()).toBe(2.3); expect(unknown.startTime()).toBe(2.4);
  });
});

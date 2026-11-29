import {describe,it,expect} from 'vitest';
import {applySubtitleComposition} from './subtitle-composition.js';

describe('subtitle composition',()=>{
  it('escapes captions, replaces old overlays, and extends the last scene',()=>{
    const input='<!doctype html><body><div id="root" data-duration="2"><section class="clip" data-start="0" data-duration="2"></section></div><script>window.__timelines["main"].to("#sub-0", { opacity: 1, duration: 0.2 }, 0);</script><div id="sub-0" class="sub-overlay" style="">old</div></body>';
    const html=applySubtitleComposition(input,[{start:0,end:2.5,text:'<script>evil</script>'}],{},3);
    expect(html).not.toContain('class="sub-overlay"'); expect(html).not.toContain('"#sub-0"');
    expect(html).toContain('&lt;script&gt;evil&lt;/script&gt;'); expect(html).toContain('data-duration="3"');
    expect(applySubtitleComposition(html,[],{},1).match(/narration-subtitles:start/g)).toHaveLength(1);
  });
  it('rejects unsafe numeric styles',()=>{
    expect(()=>applySubtitleComposition('<body></body>',[],{fontSize:99999},1)).toThrow();
  });
  it('highlights aligned words only when the cue text matches',()=>{
    const words=[{text:'Bună',start:0,end:.5},{text:'lume',start:.6,end:1}];
    const html=applySubtitleComposition('<body></body>',[{start:0,end:1,text:'Bună lume'}],{highlightWords:true},1,words);
    expect(html).toContain('id="narration-word-0-0"');
    expect(html).toContain("color:'#ffd966'");
    const edited=applySubtitleComposition('<body></body>',[{start:0,end:1,text:'Alt text'}],{highlightWords:true},1,words);
    expect(edited).not.toContain('narration-word-');
  });
  it('applies subtitle animation and line limits without unsafe style values',()=>{
    const html=applySubtitleComposition('<body></body>',[{start:0,end:2,text:'Subtitle'}],{animation:'fade',maxLines:3},2);
    expect(html).toContain('-webkit-line-clamp:3');
    expect(html).toContain("tl.fromTo('#narration-cue-0'");
    expect(()=>applySubtitleComposition('<body></body>',[],{maxLines:999},1)).toThrow();
  });
});

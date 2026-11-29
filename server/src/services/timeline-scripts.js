/**
 * The small scripts the editor adds to a composition: moving tweens with their
 * scenes after a timing change, and the per-element entrance animations.
 */
import { parseHtml, findRoot } from './composition-html.js';

export const ANIMATIONS = ['none', 'fade', 'from-bottom', 'from-top', 'from-left', 'from-right', 'zoom', 'pop'];

// Marks the tweens added for an element, so retiming leaves them alone.
const OWN_TWEEN = 'www2video-anim';
const json = value => JSON.stringify(value).replace(/</g, '\\u003c');

/**
 * Run `body` once, when the timeline `t` is available. Many compositions build it
 * on DOMContentLoaded or load, after the scripts at the end of the body have run.
 * The renderer also runs composition scripts after the page has loaded and holds
 * back their DOMContentLoaded listeners, so the page state says nothing: always
 * listen, in order after the composition's own listeners.
 */
const onTimeline = (ready, body) => `(function(){var done=false;function run(){if(done)return;var root=document.querySelector('[data-composition-id]'),id=root&&root.getAttribute('data-composition-id'),t=id&&window.__timelines&&window.__timelines[id];if(!t||!t.getChildren${ready})return;done=true;${body}}run();if(!done){document.addEventListener('DOMContentLoaded',run);window.addEventListener('load',run);setTimeout(run,0);}})();`;

/** Move each scene-only tween with its scene; end-of-scene tweens follow the end. */
export const retimeScript = changes => `<script data-www2video="retime">${onTimeline('||!t.getChildren(false,true,false).length', `var changes=${json(changes)};t.getChildren(false,true,false).forEach(function(child){if(!child.targets||!child.startTime||(child.vars&&child.vars.data==='${OWN_TWEEN}'))return;var targets=child.targets(),scene=null;if(!targets.length)return;for(var i=0;i<targets.length;i++){var el=targets[i];if(!el||!el.closest)return;var node=el.closest('.clip'),owner=node?node.id:el.getAttribute('data-scene');if(!owner||(scene&&scene!==owner))return;scene=owner;}var c=changes[scene];if(!c)return;var at=child.startTime();child.startTime(Math.max(0,at+(at>=c.end-0.5?c.endShift:c.startShift)));});`)}</script>`;

// Versions saved earlier ran the retiming at once, which did nothing when the timeline was built later.
const EARLY_RETIME = /<script>\(function\(\)\{var root=document\.querySelector\('\[data-composition-id\]'\),id=root&&root\.getAttribute\('data-composition-id'\),t=id&&window\.__timelines&&window\.__timelines\[id\],changes=(\{[\s\S]*?\});if\(!t\|\|!t\.getChildren\)return;[\s\S]*?\}\)\(\);<\/script>/g;

// Any earlier form of the script is brought up to date.
const SAVED_RETIME = /<script data-www2video="retime">[\s\S]*?var changes=(\{[\s\S]*?\});t\.getChildren[\s\S]*?<\/script>/g;

export const healRetiming = html => [EARLY_RETIME, SAVED_RETIME].reduce((out, pattern) => out.replace(pattern, (script, changes) => {
  try { return retimeScript(JSON.parse(changes)); } catch { return script; }
}), html);

// Placed right after GSAP: elements with their own animation are left out of the original tweens.
const PATCH = `<script data-www2video="anim-patch">(function(){if(!window.gsap||window.__www2videoPatched)return;window.__www2videoPatched=true;var proto=gsap.core.Timeline.prototype;var spare=document.createElement('i');function owned(el){return !!(el&&el.getAttribute&&el.getAttribute('data-anim'));}function keep(targets){var list;try{list=gsap.utils.toArray(targets);}catch(e){return targets;}if(!list.some(owned))return targets;var rest=list.filter(function(el){return !owned(el);});return rest.length?rest:[spare];}[proto,gsap].forEach(function(owner){['from','to','fromTo','set'].forEach(function(name){var original=owner[name];if(!original)return;owner[name]=function(targets){var args=Array.prototype.slice.call(arguments);if(!(args[1]&&args[1].data==='${OWN_TWEEN}'))args[0]=keep(targets);return original.apply(this,args);};});});})();</script>`;

const APPLY = `<script data-www2video="anim-apply">${onTimeline('', `var from={fade:{opacity:0},'from-bottom':{opacity:0,y:70},'from-top':{opacity:0,y:-70},'from-left':{opacity:0,x:-140},'from-right':{opacity:0,x:140},zoom:{opacity:0,scale:0.6},pop:{opacity:0,scale:0.3,ease:'back.out(1.8)'}};if(!window.__www2videoPatched||!t.from)return;Array.prototype.forEach.call(document.querySelectorAll('[data-anim]'),function(el){var preset=from[el.getAttribute('data-anim')];if(!preset)return;var owner=el.getAttribute('data-scene'),scene=el.closest('.clip')||(owner&&document.getElementById(owner));var start=scene?Number(scene.getAttribute('data-start'))||0:0,length=scene?Number(scene.getAttribute('data-duration'))||0:0;var at=Math.max(0,Number(el.getAttribute('data-anim-at'))||0);if(length)at=Math.min(at,Math.max(0,length-0.1));var vars={duration:Math.max(0.05,Number(el.getAttribute('data-anim-duration'))||0.6),ease:'power2.out',data:'${OWN_TWEEN}'};for(var key in preset)vars[key]=preset[key];t.from(el,vars,start+at);});`)}</script>`;

// With the line break it was inserted with, so applying this twice changes nothing.
const MANAGED = /\n?<script data-www2video="anim-(?:patch|apply)">[\s\S]*?<\/script>/g;

/** Add the animation scripts when an element asks for them, and remove them otherwise. */
export function ensureAnimationScripts(html) {
  const clean = html.replace(MANAGED, '');
  const { elements } = parseHtml(clean);
  if (!findRoot(elements) || !elements.some(element => element.attrs['data-anim'])) return clean;
  const library = [...clean.matchAll(/<script\b[^>]*\bsrc=["'][^"']*gsap[^"']*["'][^>]*>\s*<\/script>/gi)].at(-1);
  // With GSAP inlined, the patch goes before the script that builds the timeline.
  const own = library ? null : [...clean.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/gi)].find(match => match[0].includes('__timelines'));
  const at = library ? library.index + library[0].length : own?.index;
  if (at === undefined) return clean;
  const patched = `${clean.slice(0, at)}\n${PATCH}${clean.slice(at)}`;
  return patched.replace(/<\/body>(?![\s\S]*<\/body>)/i, () => `\n${APPLY}</body>`);
}

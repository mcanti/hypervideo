/** The editable state of a video: brief plus generation settings. */
const DEFAULTS = {
  brief: '', audience: '', creativeStyle: '', creativeGoal: '', brandColor: '', brandFont: '', artStyle: 'auto',
  duration: 10, width: 1280, height: 720, useAudio: false, audioPrompt: '', narrationStyle: '', voiceName: 'Kore', useWebsite: false, sourceUrl: '', threeD: 'auto',
  // Recap of an uploaded clip: its own settings, and the clip whose rights confirmation was unticked.
  // (A YouTube material keeps these with it.)
  sourceDeclinedFor: '', summaryNarration: true, summaryDuration: 60, sourceFrom: '', sourceTo: '', sourceFrames: 100,
};
export const FORM_KEYS = Object.keys(DEFAULTS);

// Before "automatic" existed, every video carried these two as if they had been chosen.
function dropOldDefaults(form, settings) {
  if (settings?.artStyle !== undefined) return form;
  if (form.brandColor === '#7667e8') form.brandColor = '';
  if (form.brandFont === 'Arial') form.brandFont = '';
  return form;
}

export function draftForm({ brief = '', settings = {} } = {}) {
  const form = { ...DEFAULTS };
  for (const key of FORM_KEYS) if (settings?.[key] !== undefined && settings[key] !== null) form[key] = settings[key];
  form.brief = brief || '';
  return dropOldDefaults(form, settings);
}

/** The form as it was when a version was created; older versions miss some keys. */
export function versionForm(version) {
  const settings = version.settings || {};
  const form = draftForm({ brief: version.prompt, settings });
  form.useAudio = !!(settings.useAudio || settings.audioPrompt);
  form.useWebsite = settings.useWebsite ?? !!settings.sourceUrl;
  if (settings.brandColor === undefined && settings.brandColors?.[0]) form.brandColor = settings.brandColors[0];
  if (settings.brandFont === undefined && settings.brandFonts?.[0]) form.brandFont = settings.brandFonts[0];
  return dropOldDefaults(form, settings);
}

// Generation trims text, so surrounding spaces do not count as a change.
const comparable = form => JSON.stringify(FORM_KEYS.map(key => key === 'duration' ? Number(form[key]) : typeof form[key] === 'string' ? form[key].trim() : form[key]));
export const sameForm = (first, second) => comparable(first) === comparable(second);

/**
 * What a project shows when it opens: unsent edits stay with their version,
 * otherwise the newest version. Versions arrive newest first.
 */
export function initialState(draft, versions) {
  const usable = versions.filter(version => version.videoId);
  const latest = usable[0] || null;
  const own = usable.find(version => version.id === draft.settings?.draftVersionId);
  const form = draftForm(draft);
  // Only edits the user really made are restored; a saved copy that merely lags behind is not.
  if (own && draft.settings.draftDirty && !sameForm(form, versionForm(own))) return { base: own, form };
  if (latest && (own || !draft.brief)) return { base: latest, form: versionForm(latest) };
  return { base: latest, form };
}

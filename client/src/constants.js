export const GEMINI_VOICES = [
  { name: 'Kore', label: 'Female / Firm, strong, authoritative yet approachable' },
  { name: 'Aoede', label: 'Female / Breezy, light and airy, melodic' },
  { name: 'Autonoe', label: 'Female / Bright, clear and optimistic' },
  { name: 'Callirrhoe', label: 'Female / Easy-going, relaxed and natural' },
  { name: 'Despina', label: 'Female / Smooth, polished and flowing' },
  { name: 'Erinome', label: 'Female / Clear, crisp and precise' },
  { name: 'Gacrux', label: 'Female / Mature, warm and seasoned' },
  { name: 'Laomedeia', label: 'Female / Upbeat, energetic and lively' },
  { name: 'Leda', label: 'Female / Youthful, fresh and friendly' },
  { name: 'Pulcherrima', label: 'Female / Forward, direct and confident' },
  { name: 'Sadachbia', label: 'Female / Lively, spirited and bright' },
  { name: 'Schedar', label: 'Female / Even, balanced and steady' },
  { name: 'Sulafat', label: 'Female / Warm, gentle and reassuring' },
  { name: 'Umbriel', label: 'Female / Easy-going, casual and natural' },
  { name: 'Vindemiatrix', label: 'Female / Gentle, soft and calming' },
  { name: 'Zephyr', label: 'Female / Bright, clear and fresh' },
  { name: 'Achernar', label: 'Female / Soft, gentle and soothing' },
  { name: 'Puck', label: 'Male / Upbeat, lively and energetic' },
  { name: 'Charon', label: 'Male / Informative, calm and professional' },
  { name: 'Fenrir', label: 'Male / Excitable, dynamic and expressive' },
  { name: 'Alnilam', label: 'Male / Firm, strong and grounded' },
  { name: 'Orus', label: 'Male / Firm, solid and confident' },
  { name: 'Algenib', label: 'Male / Gravelly, rich and textured' },
  { name: 'Algieba', label: 'Male / Smooth, mellow and flowing' },
  { name: 'Achird', label: 'Male / Friendly, warm and approachable' },
  { name: 'Enceladus', label: 'Male / Breathy, intimate and close' },
  { name: 'Iapetus', label: 'Male / Clear, crisp and articulate' },
  { name: 'Rasalgethi', label: 'Male / Informative, educational and precise' },
  { name: 'Sadaltager', label: 'Male / Knowledgeable, authoritative yet approachable' },
  { name: 'Zubenelgenubi', label: 'Male / Casual, laid-back and conversational' },
];

/** Output sizes of the renderer; keep in step with server/src/services/render-options.js. */
export const RENDER_SIZES = ['1920x1080', '1080x1920', '1080x1080', '2560x1440', '1440x2560', '1440x1440', '3840x2160', '2160x3840', '2160x2160'];

export const RESOLUTIONS = [
  { value: '1280x720', label: '1280×720 (HD)' },
  { value: '1920x1080', label: '1920×1080 (Full HD)' },
  { value: '2560x1440', label: '2560×1440 (2K)' },
  { value: '720x1280', label: '720×1280 (Reels)' },
  { value: '1080x1920', label: '1080×1920 (Full Reels)' },
  { value: '1080x1080', label: '1080×1080 (Square)' },
];

/** Looks a video can be given; keep in step with server/src/services/art-direction.js. */
export const ART_STYLES = [
  { id: 'editorial', label: 'Revistă editorială' }, { id: 'brutalist', label: 'Brutalist' }, { id: 'swiss', label: 'Grilă elvețiană' },
  { id: 'poster', label: 'Afiș tipografic' }, { id: 'cinematic', label: 'Cinematografic' }, { id: 'data', label: 'Infografic' },
  { id: 'collage', label: 'Colaj de hârtie' }, { id: 'gradient', label: 'Gradient luminos' }, { id: 'blueprint', label: 'Plan tehnic' },
  { id: 'retro', label: 'Retro anii ’70' },
];

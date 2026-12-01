/** Which project material an image or clip of the composition shows. */
export const materialIdOf = src => /(?:media|assets)\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/i.exec(src || '')?.[1] || null;
export const materialOf = (assets, src) => (assets || []).find(asset => asset.id === materialIdOf(src)) || null;

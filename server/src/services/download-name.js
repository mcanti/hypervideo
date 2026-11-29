/** The name of a downloaded MP4: project, version number and render date. */
import fs from 'node:fs/promises';
import { studioRead } from './studio-store.js';

// The container runs on UTC; dates follow the users' calendar.
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest', year: 'numeric', month: '2-digit', day: '2-digit' });

/** `Cursuri Română (copy)` -> `cursuri-romana-copy`. */
export const slug = name => String(name || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '');

/** `proiect-v3-2026-11-29.mp4`; a video outside any project is named by its id. */
export async function videoFileName(video) {
  const owner = await studioRead(data => {
    const version = data.versions.find(item => item.videoId === video.id);
    const project = version && data.projects.find(item => item.id === version.projectId);
    if (!project) return null;
    // Versions without a stored number are numbered by age, as in the version list.
    const byAge = data.versions.filter(item => item.projectId === project.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { name: project.name, number: version.number ?? byAge.indexOf(version) + 1 };
  });
  const date = day.format((await fs.stat(video.render_path)).mtime);
  const parts = owner ? [slug(owner.name) || 'proiect', `v${owner.number}`] : ['www2video', video.id.slice(0, 8)];
  return `${[...parts, date].join('-')}.mp4`;
}

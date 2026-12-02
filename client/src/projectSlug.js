/** The project's address, `/proiect/<slug>`: made from its name, unique among projects. */
const PREFIX = '/proiect/';

const plain = name => String(name).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 60).replace(/-+$/, '') || 'proiect';
const withId = project => `${plain(project.name)}-${project.id.slice(0, 6)}`;

/** The slug of every project, by id. Of two with the same name, the older one keeps the short form. */
export function projectSlugs(projects) {
  const slugs = new Map(), taken = new Set();
  for (const project of [...projects].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))) {
    let slug = plain(project.name);
    if (taken.has(slug)) slug = withId(project);
    if (taken.has(slug)) slug = `${plain(project.name)}-${project.id}`;
    taken.add(slug); slugs.set(project.id, slug);
  }
  return slugs;
}

export function projectPath(projects, id) {
  const slug = projectSlugs(projects).get(id);
  return slug ? `${PREFIX}${slug}` : '/';
}

export const slugOfPath = pathname => pathname.startsWith(PREFIX) ? pathname.slice(PREFIX.length).replace(/\/+$/, '').toLowerCase() : null;

/** An address with the id in it keeps working after an older namesake is gone. */
export function findBySlug(projects, slug) {
  const slugs = projectSlugs(projects);
  return projects.find(project => slugs.get(project.id) === slug) || projects.find(project => withId(project) === slug) || null;
}

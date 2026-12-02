import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BrowserRouter } from 'react-router-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { I18nProvider } from '../i18n/useTranslation.jsx';
import Studio from './Studio.jsx';
import Generator from './Generator.jsx';

const studio = () => render(<I18nProvider><BrowserRouter><Studio /></BrowserRouter></I18nProvider>);
const go = path => window.history.replaceState({}, '', path);

describe('project studio', () => {
  beforeEach(() => go('/'));
  it('shows the chosen project in the address and follows the address', async () => {
    const items = [{id:'slug-alpha',name:'Ghid.Live',createdAt:'1',assets:[],versions:[],brief:'Primul'},{id:'slug-beta',name:'Beta',createdAt:'2',assets:[],versions:[],brief:'Al doilea'}];
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      if (options?.method === 'PATCH') { const body = JSON.parse(options.body); if (body.name) items[0].name = body.name; return {ok:true,json:async()=>({})}; }
      return {ok:true,json:async()=>url === '/api/projects' ? items.map(item=>({...item})) : {...items.find(item=>url.endsWith(item.id))}};
    }));
    studio();
    fireEvent.click(await screen.findByRole('button',{name:/Ghid\.Live/}));
    expect(await screen.findByDisplayValue('Primul')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/proiect/ghid-live');
    fireEvent.click(screen.getByRole('button',{name:/Beta/}));
    expect(await screen.findByDisplayValue('Al doilea')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/proiect/beta');
    window.history.back();
    expect(await screen.findByDisplayValue('Primul')).toBeInTheDocument();
    vi.spyOn(window,'prompt').mockReturnValue('Nume nou');
    fireEvent.click(screen.getByRole('button',{name:'Redenumește proiectul'}));
    await waitFor(()=>expect(window.location.pathname).toBe('/proiect/nume-nou'));
    expect(await screen.findByRole('heading',{name:'Nume nou'})).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    window.prompt.mockRestore();
  });
  it('keeps the open project when its old address passes to a namesake', async () => {
    const items = [{id:'older-111',name:'Dublu',createdAt:'1',assets:[],versions:[],brief:'Cel vechi'},{id:'newer-222',name:'Dublu',createdAt:'2',assets:[],versions:[],brief:'Cel nou'}];
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      if (options?.method === 'PATCH') { const body = JSON.parse(options.body); if (body.name) items[0].name = body.name; return {ok:true,json:async()=>({})}; }
      return {ok:true,json:async()=>url === '/api/projects' ? items.map(item=>({...item})) : {...items.find(item=>url.endsWith(item.id))}};
    }));
    go('/proiect/dublu');
    studio();
    expect(await screen.findByDisplayValue('Cel vechi')).toBeInTheDocument();
    vi.spyOn(window,'prompt').mockReturnValue('Redenumit');
    fireEvent.click(screen.getByRole('button',{name:'Redenumește proiectul'}));
    await waitFor(()=>expect(window.location.pathname).toBe('/proiect/redenumit'));
    expect(await screen.findByRole('heading',{name:'Redenumit'})).toBeInTheDocument();
    expect(screen.getByDisplayValue('Cel vechi')).toBeInTheDocument();
    window.prompt.mockRestore();
  });
  it('opens the project of a pasted address, keeping its query, and says when there is none', async () => {
    const project = {id:'direct-1',name:'Direct',createdAt:'1',assets:[],versions:[],brief:'Din adresă'};
    vi.stubGlobal('fetch', vi.fn(async url => ({ok:true,json:async()=>url === '/api/projects' ? [project] : project})));
    go('/proiect/direct?debug=true');
    const first = studio();
    expect(await screen.findByDisplayValue('Din adresă')).toBeInTheDocument();
    expect(window.location.search).toBe('?debug=true');
    first.unmount();
    go('/proiect/nu-exista');
    studio();
    expect(await screen.findByRole('alert')).toHaveTextContent('Proiectul „nu-exista” nu există.');
    expect(window.location.pathname).toBe('/');
  });
  it('prevents edits while saving and opening another project', async () => {
    const first = {id:'navigation-a',name:'Alpha',brief:'Original',assets:[],versions:[]};
    const second = {id:'navigation-b',name:'Beta',brief:'Beta brief',assets:[],versions:[]};
    let resolveSecond;
    const fetcher = vi.fn((url, options) => {
      if (url === '/api/projects') return Promise.resolve({ok:true,json:async()=>[first,second]});
      if (options?.method === 'PATCH') return Promise.resolve({ok:true,json:async()=>({})});
      if (url.endsWith('/navigation-a')) return Promise.resolve({ok:true,json:async()=>first});
      if (url.endsWith('/navigation-b')) return new Promise(resolve => {resolveSecond=resolve;});
      return Promise.resolve({ok:true,json:async()=>({})});
    });
    vi.stubGlobal('fetch',fetcher);
    studio();
    fireEvent.click(await screen.findByRole('button',{name:/Alpha/}));
    const prompt=await screen.findByPlaceholderText(/Descrie videoclipul/);
    fireEvent.change(prompt,{target:{value:'A draft that must survive'}});
    fireEvent.click(screen.getByRole('button',{name:/Beta/}));
    await waitFor(()=>expect(resolveSecond).toBeTypeOf('function'));
    expect(prompt).toBeDisabled();
    expect(fetcher.mock.calls.some(([url,options])=>url.endsWith('/navigation-a') && options?.method === 'PATCH' && JSON.parse(options.body).brief === 'A draft that must survive')).toBe(true);
    resolveSecond({ok:true,json:async()=>second});
    await waitFor(()=>expect(screen.getByPlaceholderText(/Descrie videoclipul/)).toHaveValue('Beta brief'));
  });
  it('opens a persisted project and displays its library', async () => {
    const project = { id:'project-1', name:'Campanie', brief:'', assets:[{id:'asset-1',name:'produs.png',kind:'image',url:'/asset'}], versions:[] };
    vi.stubGlobal('fetch', vi.fn(async url => ({ ok:true, json:async () => url === '/api/projects' ? [project] : project })));
    studio();
    fireEvent.click(await screen.findByRole('button', {name:/Campanie/}));
    expect(await screen.findByText('produs.png')).toBeInTheDocument();
    expect(screen.getByText('Versiuni proiect')).toBeInTheDocument();
  });
  it('sets up the summary of a YouTube link before adding it, and downloads other links', async () => {
    const youtube = { id:'yt-1', name:'Interviu', kind:'youtube', url:'https://www.youtube.com/watch?v=PmkWP0muTqI', youtube:{url:'https://www.youtube.com/watch?v=PmkWP0muTqI',author:'Autor',rights:true,narration:false,duration:45,from:'1:00',to:'',frames:40} };
    const project = { id:'yt-project', name:'Video', brief:'', assets:[youtube], versions:[] };
    const fetcher = vi.fn(async url => ({ok:true,json:async()=>url === '/api/projects' ? [project] : url.startsWith('/api/video/source-info') ? {title:'Alt video',author:'Cineva'} : project}));
    vi.stubGlobal('fetch', fetcher);
    studio();
    fireEvent.click(await screen.findByRole('button', {name:/Video/}));
    fireEvent.click(await screen.findByRole('tab', {name:/Materiale/}));
    expect(await screen.findByText('45 s · fără narațiune · intervalul 1:00–final · 40 cadre')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name:'Setări sumar Interviu'}));
    expect(screen.getByRole('dialog', {name:'Setările video-sumarului'})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name:'Renunță'}));
    const field = screen.getByRole('textbox', {name:'Link material'});
    fireEvent.change(field, {target:{value:'https://youtu.be/dQw4w9WgXcQ'}});
    fireEvent.click(screen.getByRole('button', {name:'Importă'}));
    expect(await screen.findByText('Alt video')).toBeInTheDocument();
    expect(fetcher.mock.calls.some(([url])=>url.includes('/assets/'))).toBe(false);
    expect(screen.getByRole('checkbox', {name:/Am dreptul/})).toBeChecked();
    fireEvent.click(screen.getByRole('button', {name:'Adaugă în materiale'}));
    await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const [, options] = fetcher.mock.calls.find(([url])=>url === '/api/projects/yt-project/assets/youtube');
    expect(JSON.parse(options.body).url).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(field).toHaveValue('');
    fireEvent.change(field, {target:{value:'https://example.com/poza.png'}});
    fireEvent.click(screen.getByRole('button', {name:'Importă'}));
    await waitFor(()=>expect(fetcher.mock.calls.some(([url])=>url === '/api/projects/yt-project/assets/import')).toBe(true));
  });
  it('uploads every dropped file and reports the ones that fail', async () => {
    const project = { id:'drop-project', name:'Depozit', brief:'', assets:[], versions:[] };
    const fetcher = vi.fn(async url => url.includes('name=rau.txt') ? {ok:false,json:async()=>({error:'Unsupported or invalid media file'})} : {ok:true,json:async()=>url === '/api/projects' ? [project] : project});
    vi.stubGlobal('fetch', fetcher);
    studio();
    fireEvent.click(await screen.findByRole('button', {name:/Depozit/}));
    const zone = await screen.findByText('Trage fișierele aici');
    const files = [new File(['a'],'rau.txt'), new File(['b'],'poza.png',{type:'image/png'})];
    fireEvent.drop(zone, {dataTransfer:{files, types:['Files']}});
    expect(await screen.findByRole('alert')).toHaveTextContent('rau.txt (Unsupported or invalid media file)');
    const uploads = fetcher.mock.calls.map(([url])=>url).filter(url=>url.includes('/assets/upload'));
    expect(uploads).toEqual(['/api/projects/drop-project/assets/upload?name=rau.txt','/api/projects/drop-project/assets/upload?name=poza.png']);
  });
  it('creates a project from the + dialog and keeps the name when it fails', async () => {
    const created = { id:'new-project', name:'Toamnă', brief:'', assets:[], versions:[] };
    let attempts = 0;
    const fetcher = vi.fn(async (url, options) => options?.method === 'POST'
      ? (attempts++ ? {ok:true,json:async()=>created} : {ok:false,json:async()=>({error:'Nu s-a putut crea.'})})
      : {ok:true,json:async()=>url === '/api/projects' ? (attempts > 1 ? [created] : []) : created});
    vi.stubGlobal('fetch', fetcher);
    studio();
    expect(screen.queryByRole('textbox', {name:/Numele proiectului/})).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', {name:/Proiect nou/})[0]);
    const field = screen.getByRole('textbox', {name:/Numele proiectului/});
    expect(field).toHaveFocus();
    fireEvent.change(field, {target:{value:'  Toamnă '}});
    fireEvent.click(screen.getByRole('button', {name:'Creează proiect'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nu s-a putut crea.');
    expect(field).toHaveValue('  Toamnă ');
    fireEvent.click(screen.getByRole('button', {name:'Creează proiect'}));
    expect(await screen.findByRole('heading', {name:'Toamnă'})).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(JSON.parse(fetcher.mock.calls.find(([,o])=>o?.method==='POST')[1].body)).toEqual({name:'Toamnă'});
  });
  it('inserts stable asset references through the mention picker', () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ok:true,json:async()=>({})})));
    const asset = {id:'12345678-1234-4234-8234-123456789abc',name:'logo.png',kind:'image'};
    render(<I18nProvider><Generator project={{id:'p1',brief:'',assets:[asset],versions:[]}} /></I18nProvider>);
    const prompt = screen.getByPlaceholderText(/Descrie videoclipul/);
    fireEvent.change(prompt,{target:{value:'Folosește @lo',selectionStart:13}});
    fireEvent.click(screen.getByRole('option', {name:/logo.png/}));
    expect(prompt.value).toContain(`@[logo.png](${asset.id})`);
  });
  it('restores a locally preserved brief and settings after a reload', () => {
    vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({})})));
    const project={id:'restore-test',brief:'Server draft',settings:{duration:10},assets:[],versions:[]};
    localStorage.setItem('www2video_pending_draft_restore-test',JSON.stringify({brief:'Draft recuperat',settings:{duration:25}}));
    render(<I18nProvider><Generator project={project}/></I18nProvider>);
    expect(screen.getByPlaceholderText(/Descrie videoclipul/)).toHaveValue('Draft recuperat');
    fireEvent.click(screen.getByText('Setări'));
    expect(screen.getByDisplayValue('25')).toBeInTheDocument();
    localStorage.removeItem('www2video_pending_draft_restore-test');
  });
});

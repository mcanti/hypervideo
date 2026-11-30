import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { I18nProvider } from '../i18n/useTranslation.jsx';
import Studio from './Studio.jsx';
import Generator from './Generator.jsx';

describe('project studio', () => {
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
    render(<I18nProvider><Studio /></I18nProvider>);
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
    render(<I18nProvider><Studio /></I18nProvider>);
    fireEvent.click(await screen.findByRole('button', {name:/Campanie/}));
    expect(await screen.findByText('produs.png')).toBeInTheDocument();
    expect(screen.getByText('Versiuni proiect')).toBeInTheDocument();
  });
  it('sets up the summary of a YouTube link before adding it, and downloads other links', async () => {
    const youtube = { id:'yt-1', name:'Interviu', kind:'youtube', url:'https://www.youtube.com/watch?v=PmkWP0muTqI', youtube:{url:'https://www.youtube.com/watch?v=PmkWP0muTqI',author:'Autor',rights:true,narration:false,duration:45,from:'1:00',to:'',frames:40} };
    const project = { id:'yt-project', name:'Video', brief:'', assets:[youtube], versions:[] };
    const fetcher = vi.fn(async url => ({ok:true,json:async()=>url === '/api/projects' ? [project] : url.startsWith('/api/video/source-info') ? {title:'Alt video',author:'Cineva'} : project}));
    vi.stubGlobal('fetch', fetcher);
    render(<I18nProvider><Studio /></I18nProvider>);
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
    render(<I18nProvider><Studio /></I18nProvider>);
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
    render(<I18nProvider><Studio /></I18nProvider>);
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

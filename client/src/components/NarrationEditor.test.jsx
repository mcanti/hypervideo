import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import NarrationEditor from './NarrationEditor.jsx';

it('edits pauses and subtitles, then sends a non-destructive version request', async () => {
  const apply = vi.fn();
  const fetcher = vi.fn(async (_url, options) => ({ok:true,json:async()=>options?.method === 'POST' ? {videoId:'v2',versionId:'new',status:'composition_ready'} : {transcript:'Salut',audioUrl:'/audio.wav',sourceDuration:2,clips:[{type:'source',start:0,end:2,volume:1}],words:[],cues:[],style:{}}}));
  vi.stubGlobal('fetch', fetcher);
  render(<NarrationEditor projectId="p" version={{id:'v'}} onApplied={apply}/>);
  fireEvent.click(await screen.findByText('Pauză'));
  fireEvent.click(screen.getByText('Subtitrări'));
  fireEvent.click(screen.getByText('Adaugă'));
  fireEvent.change(screen.getByLabelText('Text subtitrare 1'),{target:{value:'Salut!'}});
  fireEvent.click(screen.getByText('Creează versiune'));
  await waitFor(()=>expect(apply).toHaveBeenCalledWith(expect.objectContaining({versionId:'new'})));
  const payload = JSON.parse(fetcher.mock.calls.at(-1)[1].body);
  expect(payload.clips).toHaveLength(2);
  expect(payload.cues[0].text).toBe('Salut!');
});

it('warns before moving a scene and preserves the last time if its word is cut', async () => {
  const fetcher=vi.fn(async (_url,options)=>({ok:true,json:async()=>options?.method === 'POST' ? {videoId:'v2',versionId:'next',status:'composition_ready'} : {transcript:'Salut',audioUrl:'/audio.wav',sourceDuration:2,clips:[{type:'source',start:0,end:2,volume:1}],words:[{id:'word-1',text:'Salut',start:0.4,end:0.7}],cues:[],style:{},scenes:[{id:'scene-0',start:0,end:2}],anchors:[]}}));
  vi.stubGlobal('fetch',fetcher);
  render(<NarrationEditor projectId="p" version={{id:'v'}} onApplied={()=>{}}/>);
  fireEvent.click(await screen.findByText('Ancorează scenele la narare'));
  fireEvent.change(screen.getByLabelText('Început scenă'),{target:{value:'word-1'}});
  expect(screen.getByText(/Animațiile imbricate/)).toBeInTheDocument();
  expect(screen.getByText('Creează versiune')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('De la'),{target:{value:'1'}});
  expect(screen.getByText(/Unele ancore nu mai au cuvântul/)).toBeInTheDocument();
  expect(screen.getByText(/Lipsă; ultimul timp: 0.4s/)).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Am verificat timpii ancorați lipsă'));
  fireEvent.click(screen.getByLabelText('Voi verifica animațiile în previzualizare'));
  fireEvent.click(screen.getByText('Creează versiune'));
  await waitFor(()=>expect(fetcher.mock.calls.at(-1)[0]).toMatch(/\/apply$/));
  expect(JSON.parse(fetcher.mock.calls.at(-1)[1].body).anchors[0]).toMatchObject({wordId:'word-1',lastTime:0.4});
});

it('edits subtitles without fabricating an audio source', async () => {
  const applied=vi.fn();
  const fetcher=vi.fn(async (_url,options)=>({ok:true,json:async()=>options?.method === 'POST' ? {videoId:'v2',versionId:'new',status:'composition_ready'} : {transcript:'',audioUrl:null,sourceDuration:4,clips:[],words:[],cues:[],style:{},scenes:[],anchors:[]}}));
  vi.stubGlobal('fetch',fetcher);
  render(<NarrationEditor projectId="p" version={{id:'silent'}} onApplied={applied}/>);
  fireEvent.click(await screen.findByText('Adaugă'));
  fireEvent.change(screen.getByLabelText('Text subtitrare 1'),{target:{value:'O subtitrare'}});
  fireEvent.click(screen.getByText('Creează versiune'));
  await waitFor(()=>expect(applied).toHaveBeenCalled());
  const payload=JSON.parse(fetcher.mock.calls.at(-1)[1].body);
  expect(payload.clips).toEqual([]); expect(payload.words).toEqual([]); expect(payload.cues[0].text).toBe('O subtitrare');
  fireEvent.click(screen.getByText('Narare'));
  expect(screen.getByText(/fără a modifica sunetul/)).toBeInTheDocument();
  expect(screen.queryByText('Pauză')).not.toBeInTheDocument();
});

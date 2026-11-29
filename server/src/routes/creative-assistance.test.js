import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
const model = vi.hoisted(() => ({ generateContent:vi.fn() }));
vi.mock('@google/generative-ai', () => ({GoogleGenerativeAI: class { getGenerativeModel() { return model; } }}));
import videoRouter from './video.js';
const app=express(); app.use(express.json()); app.use('/api/video',videoRouter);
const originalKey=process.env.GEMINI_API_KEY;
beforeEach(()=>{process.env.GEMINI_API_KEY='test-key'; model.generateContent.mockReset();});
afterEach(()=>{if(originalKey===undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY=originalKey;});
const response = text => ({response:{text:()=>text}});
describe('creative assistance',()=>{
  it('requires a brief and returns a clear error when Gemini is not configured',async()=>{
    expect((await request(app).post('/api/video/prompt-assist').send({prompt:' '})).status).toBe(400);
    delete process.env.GEMINI_API_KEY;
    expect((await request(app).post('/api/video/storyboard').send({prompt:'A brief'})).status).toBe(503);
  });
  it('preserves asset mentions when improving a brief',async()=>{
    const mention='@[Logo](12345678-1234-4234-8234-123456789abc)';
    model.generateContent.mockResolvedValueOnce(response(`Improved ${mention}`));
    const ok=await request(app).post('/api/video/prompt-assist').send({prompt:`Use ${mention}`});
    expect(ok.status).toBe(200); expect(ok.body.prompt).toContain(mention);
    model.generateContent.mockResolvedValueOnce(response('Improved without the reference'));
    expect((await request(app).post('/api/video/prompt-assist').send({prompt:`Use ${mention}`})).status).toBe(502);
  });
  it('accepts a storyboard and rejects invalid AI output',async()=>{
    model.generateContent.mockResolvedValueOnce(response('```json\n[{"title":"Opening","description":"A title","duration":5}]\n```'));
    const ok=await request(app).post('/api/video/storyboard').send({prompt:'A short film',duration:5});
    expect(ok.status).toBe(200); expect(ok.body.scenes).toEqual([{title:'Opening',description:'A title',duration:5}]);
    model.generateContent.mockResolvedValueOnce(response('not JSON'));
    expect((await request(app).post('/api/video/storyboard').send({prompt:'A short film'})).status).toBe(502);
  });
});

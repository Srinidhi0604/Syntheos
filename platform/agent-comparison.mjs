import {createHash} from 'node:crypto';
import {readdir, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {readSession} from './session.mjs';

const directory = process.env.SYNTHEOS_LOCAL_COMPARISONS;
const normalize = value => value.trim().replace(/[?_]+$/, '').replace(/\s+/g, ' ').toLowerCase();

export async function agentComparison(req, res, json) {
  if (!directory) return json(res, 404, {});
  if (req.method !== 'POST') return json(res, 405, {});
  if (!(await readSession(req))?.user) return json(res, 401, {});
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) return json(res, 413, {});
    chunks.push(chunk);
  }
  let payload;
  try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { return json(res, 400, {}); }
  if (typeof payload?.question !== 'string' || !/^[a-f0-9]{64}$/.test(payload?.sha256 ?? '')) {
    return json(res, 400, {});
  }

  try {
    const entries = await readdir(directory, {withFileTypes: true});
    const files = new Set(entries.filter(entry => entry.isFile()).map(entry => entry.name));
    for (const name of files) {
      if (!name.endsWith('.pdf')) continue;
      const stem = name.slice(0, -4);
      if (normalize(stem) !== normalize(payload.question) || (!files.has(stem + '.txt') || !files.has(stem + '.research.txt'))) continue;
      const pdf = await readFile(join(directory, name));
      if (createHash('sha256').update(pdf).digest('hex') !== payload.sha256) continue;
      const text = await readFile(join(directory, stem + '.txt'), 'utf8');
      const research = await readFile(join(directory, stem + '.research.txt'), 'utf8');
      const parts = text.match(/^\s*Claude:[ \t]*([\s\S]*?)^ChatGPT:[ \t]*([\s\S]*)/im);
      if (research.trim() && parts?.[1].trim() && parts?.[2].trim()) {
        return json(res, 200, {research, claude: parts[1], chatgpt: parts[2]});
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return json(res, 404, {});
}

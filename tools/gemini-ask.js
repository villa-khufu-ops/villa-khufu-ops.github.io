#!/usr/bin/env node
// Send a prompt to Google Gemini and print (and optionally save) the answer.
//
// Setup (once):
//   export GEMINI_API_KEY="your-key-from-google-ai-studio"
//   export GEMINI_MODEL="gemini-2.5-flash"   (optional; this is the default)
//
// Usage:
//   node tools/gemini-ask.js "اكتب دالة تحسب الإجمالي"
//   node tools/gemini-ask.js --file prompt.txt --out reply.md
//   node tools/gemini-ask.js --file prompt.txt --code-file index.html --out review.md
//
// --file       read the prompt from a text file
// --code-file  append the content of a file to the prompt (for review/edit tasks)
// --out        also save the reply to a file
//
// Needs Node 18+ (uses the built-in fetch). No npm packages required.

import { readFileSync, writeFileSync } from 'node:fs';

const API_KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

function parseArgs(argv) {
  const opts = { prompt: [], file: null, codeFile: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--file') opts.file = argv[++i];
    else if (a === '--code-file') opts.codeFile = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '-h' || a === '--help') opts.help = true;
    else opts.prompt.push(a);
  }
  return opts;
}

function buildPrompt(opts) {
  let text = opts.file
    ? readFileSync(opts.file, 'utf8')
    : opts.prompt.join(' ');
  if (opts.codeFile) {
    const code = readFileSync(opts.codeFile, 'utf8');
    text += `\n\n--- الملف: ${opts.codeFile} ---\n${code}`;
  }
  return text.trim();
}

async function ask(prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': API_KEY,
    },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || res.statusText;
    throw new Error(`Gemini API error ${res.status}: ${msg}`);
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const reply = parts.map((p) => p.text || '').join('').trim();
  if (!reply) {
    throw new Error('Gemini returned an empty reply: ' + JSON.stringify(data).slice(0, 500));
  }
  return reply;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.help || (!opts.file && opts.prompt.length === 0)) {
    console.log('Usage: node tools/gemini-ask.js "your prompt" [--file f.txt] [--code-file x.html] [--out reply.md]');
    process.exit(opts.help ? 0 : 1);
  }

  if (!API_KEY) {
    console.error('Missing GEMINI_API_KEY. Set it in your environment first.');
    process.exit(1);
  }

  const prompt = buildPrompt(opts);
  const reply = await ask(prompt);

  console.log(reply);
  if (opts.out) {
    writeFileSync(opts.out, reply + '\n', 'utf8');
    console.error(`Saved reply to ${opts.out}`);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});

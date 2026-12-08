'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const sourceDir = __dirname;
const html = fs.readFileSync(path.join(sourceDir, 'index.html'), 'utf8');
const renderer = fs.readFileSync(path.join(sourceDir, 'renderer.js'), 'utf8');
const preload = fs.readFileSync(path.join(sourceDir, 'preload.js'), 'utf8');
const main = fs.readFileSync(path.join(sourceDir, 'main.js'), 'utf8');

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
const idSet = new Set(ids);

test('HTML has no duplicate element IDs', () => {
  assert.equal(ids.length, idSet.size);
});

test('renderer references only IDs that exist in the HTML', () => {
  const references = [...renderer.matchAll(/\$\('([^']+)'\)/g)].map((match) => match[1]);
  const missing = [...new Set(references)].filter((id) => !idSet.has(id));
  assert.deepEqual(missing, []);
});

test('every preload IPC channel has a main-process handler', () => {
  const channels = [...preload.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map((match) => match[1]);
  const missing = channels.filter((channel) => !main.includes(`ipcMain.handle('${channel}'`));
  assert.deepEqual(missing, []);
});

test('UI and main process are configured for Groq rather than OpenAI', () => {
  const groqClient = fs.readFileSync(path.join(sourceDir, 'groq-client.js'), 'utf8');
  assert.match(html, /Groq API key settings/);
  assert.match(html, /Groq API key \(gsk_/);
  assert.match(renderer, /GROQ READY/);
  assert.match(main, /groq-key\.enc/);
  assert.match(main, /require\('\.\/groq-client'\)/);
  assert.match(groqClient, /https:\/\/api\.groq\.com\/openai\/v1\/chat\/completions/);
  assert.doesNotMatch(main, /api\.openai\.com/);
  assert.doesNotMatch(html, /OpenAI API key/i);
  assert.doesNotMatch(renderer, /OpenAI API key/i);
});

test('main process allows only one app instance', () => {
  assert.match(main, /requestSingleInstanceLock\(\)/);
  assert.match(main, /second-instance/);
});

test('an unreadable match file is set aside instead of overwritten', () => {
  assert.match(main, /\.corrupt/);
  assert.match(main, /ENOENT/);
});

test('auto-review is opt-in and only runs for normally ended matches', () => {
  assert.match(main, /autoReview: false/);
  assert.match(main, /parsed\.autoReview === true/);
  assert.match(main, /endReason !== 'game_end_event'/);
  assert.match(renderer, /lastLatestKey/);
});

test('history is trimmed by the saved limit when a match is saved, not when it is changed', () => {
  assert.match(main, /slice\(0, matchStore\.historyLimit\)/);
  assert.doesNotMatch(main.slice(main.indexOf("'history-limit:save'")), /history = matchStore\.history\.slice/);
});

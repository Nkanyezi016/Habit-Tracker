// Test helpers: start the real server on a temporary database, and talk to it with a cookie-keeping client.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TODAY = '2026-12-03';

export async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flourish-test-'));
  const port = 4000 + Math.floor(Math.random() * 2000);
  const child = spawn(process.execPath, ['--no-warnings', 'server/index.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), DB_PATH: path.join(dir, 'test.db') },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The server did not start in time.')), 15000);
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
      if (output.includes('is running')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`The server exited with code ${code}: ${output}`));
    });
  });

  return {
    base: `http://localhost:${port}`,
    dbPath: path.join(dir, 'test.db'),
    async stop() {
      child.kill();
      await new Promise((resolve) => child.once('exit', resolve));
      // Windows can hold files open for a moment after the server exits, so retry the delete.
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  };
}

// A client that keeps its own session cookie, like a browser tab.
export function client(base) {
  let cookie = '';

  async function request(method, url, body, rawBody) {
    const headers = {};
    let payload;
    if (rawBody !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = rawBody;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    if (cookie) headers.Cookie = cookie;

    const response = await fetch(base + url, { method, headers, body: payload });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) {
      const match = setCookie.match(/lbl_session=([^;]*)/);
      if (match) cookie = match[1] ? `lbl_session=${match[1]}` : '';
    }
    const text = await response.text();
    let data = text;
    try {
      data = JSON.parse(text);
    } catch (error) {
      // not JSON: keep the text
    }
    return { status: response.status, body: data, headers: response.headers };
  }

  return {
    request,
    get: (url) => request('GET', url),
    post: (url, body) => request('POST', url, body),
    put: (url, body) => request('PUT', url, body),
    patch: (url, body) => request('PATCH', url, body),
    del: (url) => request('DELETE', url),
    rawPost: (url, text) => request('POST', url, undefined, text),
    hasCookie: () => Boolean(cookie),
    clearCookie: () => { cookie = ''; }
  };
}

export function uniqueEmail(label) {
  return `${label}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

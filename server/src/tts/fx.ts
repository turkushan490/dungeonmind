import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Fx } from './voices.js';

/**
 * Which ffmpeg to run: FFMPEG_PATH, else the one on the PATH (the Docker image installs it), else the static build
 * that ships in node_modules (ffmpeg-static), so hosts without ffmpeg (turkpanel, a plain Node install) still get it.
 */
function findFfmpeg(): string | undefined {
  const works = (bin: string) => spawnSync(bin, ['-version'], { stdio: 'ignore' }).status === 0;
  if (process.env.FFMPEG_PATH && works(process.env.FFMPEG_PATH)) return process.env.FFMPEG_PATH;
  if (works('ffmpeg')) return 'ffmpeg';
  try {
    const bundled = createRequire(import.meta.url)('ffmpeg-static') as string | null;
    if (bundled && existsSync(bundled) && works(bundled)) return bundled;
  } catch {}
  return undefined;
}

let bin: string | null | undefined;
const ffmpeg = () => (bin === undefined ? (bin = findFfmpeg() ?? null) : bin);
export const hasFfmpeg = () => !!ffmpeg();

/** ffmpeg audio filters for monster and other voices. */
export function filterFor(fx: Fx, rate: number): string | undefined {
  switch (fx) {
    case 'monster':
      return `asetrate=${Math.round(rate * 0.72)},aresample=${rate},atempo=1.25,acrusher=bits=10:mix=0.25,aecho=0.8:0.7:60:0.35`;
    case 'giant':
      return `asetrate=${Math.round(rate * 0.8)},aresample=${rate},atempo=1.18,aecho=0.8:0.8:90:0.3`;
    case 'small':
      return `asetrate=${Math.round(rate * 1.3)},aresample=${rate},atempo=0.82`;
    case 'ghost':
      return 'highpass=f=300,aecho=0.8:0.88:500|900:0.4|0.25,volume=0.9';
    case 'radio':
      return 'highpass=f=500,lowpass=f=3000,acrusher=bits=8:mix=0.15';
    default:
      return;
  }
}

/**
 * WAV in → compressed audio out (Ogg/Opus when ffmpeg is there), with an optional voice effect.
 * Without ffmpeg the WAV is kept as is (and effects are skipped).
 */
export function encode(wav: Buffer, fx: Fx, rate: number): Promise<{ data: Buffer; ext: 'ogg' | 'wav'; fx: boolean }> {
  if (!hasFfmpeg()) return Promise.resolve({ data: wav, ext: 'wav', fx: false });
  const filter = filterFor(fx, rate);
  const args = ['-hide_banner', '-loglevel', 'error', '-f', 'wav', '-i', 'pipe:0', ...(filter ? ['-af', filter] : []), '-c:a', 'libopus', '-b:a', '48k', '-f', 'ogg', 'pipe:1'];
  return new Promise((ok, fail) => {
    const p = spawn(ffmpeg()!, args);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => err.push(d));
    p.on('error', fail);
    p.on('close', (code) => (code === 0 ? ok({ data: Buffer.concat(out), ext: 'ogg', fx: !!filter }) : fail(new Error(`ffmpeg: ${Buffer.concat(err).toString().slice(0, 300)}`))));
    p.stdin.on('error', () => {});
    p.stdin.end(wav);
  });
}

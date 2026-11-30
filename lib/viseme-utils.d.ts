/**
 * TypeScript ambient declarations for `/widgets/shared/viseme-utils.js`.
 *
 * This module is pure runtime JavaScript and ships as a standalone ES
 * module under `public/widgets/shared/`. Widgets that consume it from
 * TypeScript can pull these types via `/// <reference types="..." />`
 * or by mirroring the .d.ts next to their bundler entry.
 */

export type Viseme =
  | 'sil'
  | 'PP'
  | 'FF'
  | 'TH'
  | 'DD'
  | 'kk'
  | 'CH'
  | 'SS'
  | 'nn'
  | 'RR'
  | 'aa'
  | 'E'
  | 'I'
  | 'O';

export interface VisemeEvent {
  viseme: Viseme;
  /** Energy weight 0..1 — drives CSS opacity / scale. */
  weight: number;
  /** Frame start in ms relative to stream open. */
  startMs: number;
  /** Frame end in ms relative to stream open. */
  endMs: number;
}

export interface AudioToVisemeOptions {
  frameMs?: number;
  fftSize?: number;
  ac?: AudioContext;
  signal?: AbortSignal;
}

export const VISEME_INVENTORY: ReadonlyArray<Viseme>;

export function mapSpectrumToViseme(
  spectrum: Uint8Array,
  sampleRate: number,
): { viseme: Viseme; weight: number };

export function audioToVisemes(
  source: AudioBuffer | MediaStream,
  opts?: AudioToVisemeOptions,
): AsyncIterable<VisemeEvent>;

export function applyVisemesToElement(
  element: HTMLElement | SVGElement,
  source: AudioBuffer | MediaStream,
  opts?: Omit<AudioToVisemeOptions, 'signal'>,
): AbortController;

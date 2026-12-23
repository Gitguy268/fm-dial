/** The compiled link (link.c with Escher), as `npm run wasm` writes it to escher.js. */
export interface Link {
  HEAPF32: Float32Array;
  FS: { writeFile(path: string, data: Uint8Array): void; unlink(path: string): void };
  ccall(name: 'link_open', returns: 'number', types: ['string'], args: [string]): number;
  _link_in(): number;
  _link_out(): number;
  _link_set(on: number, digital: number, cn0Db: number, detuneHz: number, fresh: number): void;
  _link_run(): number;
  _link_lock(): number;
}
export default function createLink(): Promise<Link>;

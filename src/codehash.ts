import { keccak256 } from 'viem';
import type { Hex } from './types.js';

/** The chain's own EXTCODEHASH: keccak256 over the code bytes. Null when there is no code. */
export function codehash(bytecode: string | null | undefined): Hex | null {
  return bytecode && bytecode !== '0x' ? keccak256(bytecode as Hex) : null;
}

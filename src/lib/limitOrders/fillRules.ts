/**
 * Pure fill checks. A route may fill only when its guaranteed minimum still
 * meets the stricter of the signed limit and the live cap guard.
 */
import { effectiveLimit, minOutputRaw, type LimitSide } from "./math";

export function requiredMinOut(input: {
  side: LimitSide;
  inputRaw: bigint;
  inputDecimals: number;
  outputDecimals: number;
  signedGuard: string;
  signedMinOut: bigint;
  liveGuard: string | null;
}): { guard: string; minOut: bigint } {
  const guard = effectiveLimit(input.side, input.signedGuard, input.liveGuard);
  const liveMin = minOutputRaw(input.inputRaw, input.inputDecimals, input.outputDecimals, guard, input.side);
  return { guard, minOut: liveMin > input.signedMinOut ? liveMin : input.signedMinOut };
}

export function routeMeetsLimit(guaranteedOut: bigint, requiredOut: bigint): boolean {
  return guaranteedOut >= requiredOut && requiredOut > BigInt(0);
}

export function reservedCovers(balance: bigint, reserved: bigint, nextInput: bigint): boolean {
  return balance >= reserved + nextInput;
}

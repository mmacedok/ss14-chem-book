/**
 * FixedPoint2: the game stores amounts as 32-bit integers in hundredths of a unit ("cents").
 * Here an amount is a plain number holding those cents. Conversions truncate, like the game's.
 */
export type Cents = number;

const f32 = Math.fround;
const EPSILON = f32(0.00001);

/** FixedPoint2.New(float) */
export function fromFloat(value: number): Cents {
  const scaled = f32(f32(value) * 100);
  return Math.trunc(f32(scaled + f32(EPSILON * Math.sign(scaled))));
}

/** FixedPoint2.New(double), also how prototypes are read */
export function fromDouble(value: number): Cents {
  const scaled = value * 100;
  return Math.trunc(scaled + EPSILON * Math.sign(scaled));
}

export const fromInt = (value: number): Cents => value * 100;

/** (float) amount */
export const toFloat = (cents: Cents): number => f32(cents / 100);

/** The game multiplies in 32 bits, overflow included. */
export const mul = (a: Cents, b: Cents): Cents => Math.trunc(Math.imul(a, b) / 100);

export const div = (a: Cents, b: Cents): Cents => Math.trunc((100 * a) / b);

/** a * b / c with a 64-bit intermediate */
export const mulDiv = (a: number, b: number, c: number): number => Math.trunc((a * b) / c);

export const format = (cents: Cents): string => String(cents / 100);

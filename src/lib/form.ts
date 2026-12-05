import type { Context } from "hono";

export type FormBody = Record<string, string | File | (string | File)[]>;

export async function readForm(c: Context): Promise<FormBody> {
  return c.req.parseBody({ all: true });
}

/** 1 つの値（前後の空白は除く）。なければ空文字 */
export function str(body: FormBody, key: string): string {
  const v = body[key];
  const one = Array.isArray(v) ? v[0] : v;
  return typeof one === "string" ? one.trim() : "";
}

/** 同じ名前で複数送られる値（チェックボックスなど） */
export function strs(body: FormBody, key: string): string[] {
  const v = body[key];
  if (v === undefined) return [];
  return (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string");
}

/** 同じ名前で複数送られる id（1 以上の整数。重複と読めない値は除く） */
export function ids(body: FormBody, key: string): number[] {
  return [...new Set(strs(body, key).map(Number))].filter((n) => Number.isInteger(n) && n > 0);
}

/** 整数として読めなければ null */
export function int(body: FormBody, key: string): number | null {
  const s = str(body, key);
  return /^-?\d+$/.test(s) ? Number(s) : null;
}

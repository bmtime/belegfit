/** A line diff (longest common subsequence), enough for comparing two versions of a text you wrote. */
export type DiffOp = { type: "same" | "add" | "del"; text: string };

export function diffLines(before: string, after: string): DiffOp[] {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  // Trim the common start and end first: versions usually differ in a few places.
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const A = a.slice(s, a.length - e);
  const B = b.slice(s, b.length - e);
  const mid: DiffOp[] = [];
  if (A.length * B.length > 4_000_000) {
    // Too big to compare line by line: show it as replaced.
    mid.push(...A.map((t) => ({ type: "del" as const, text: t })), ...B.map((t) => ({ type: "add" as const, text: t })));
  } else {
    const L = Array.from({ length: A.length + 1 }, () => new Uint32Array(B.length + 1));
    for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0;
    let j = 0;
    while (i < A.length && j < B.length) {
      if (A[i] === B[j]) {
        mid.push({ type: "same", text: A[i] });
        i++;
        j++;
      } else if (L[i + 1][j] >= L[i][j + 1]) mid.push({ type: "del", text: A[i++] });
      else mid.push({ type: "add", text: B[j++] });
    }
    while (i < A.length) mid.push({ type: "del", text: A[i++] });
    while (j < B.length) mid.push({ type: "add", text: B[j++] });
  }
  return [...a.slice(0, s).map((t) => ({ type: "same" as const, text: t })), ...mid, ...a.slice(a.length - e).map((t) => ({ type: "same" as const, text: t }))];
}

export type Hunk = { ops: DiffOp[]; skippedBefore: number };

/** Only the changes, with a few unchanged lines around each. */
export function hunks(ops: DiffOp[], context = 2): { hunks: Hunk[]; added: number; removed: number } {
  const keep = new Array(ops.length).fill(false);
  ops.forEach((o, i) => {
    if (o.type === "same") return;
    for (let k = Math.max(0, i - context); k <= Math.min(ops.length - 1, i + context); k++) keep[k] = true;
  });
  const out: Hunk[] = [];
  let skipped = 0;
  let cur: Hunk | null = null;
  ops.forEach((o, i) => {
    if (!keep[i]) {
      skipped++;
      cur = null;
      return;
    }
    if (!cur) {
      cur = { ops: [], skippedBefore: skipped };
      out.push(cur);
      skipped = 0;
    }
    cur.ops.push(o);
  });
  return { hunks: out, added: ops.filter((o) => o.type === "add").length, removed: ops.filter((o) => o.type === "del").length };
}

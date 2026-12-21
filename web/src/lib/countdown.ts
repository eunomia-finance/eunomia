// How long something still has, in the page's language: an agent's time, mostly.
import { tx } from "./i18n";

/** "29 d 4 h", "3 h 12 m", "12 m". With `seconds`, the last hour counts down to the second —
 *  for a page that is being watched while it runs out. */
export function countdown(ms: number, opts: { seconds?: boolean } = {}): string {
  if (ms <= 0) return tx("expired", "süresi doldu");
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return tx(`${d} d ${h} h`, `${d} gün ${h} sa`);
  if (h > 0) return tx(`${h} h ${m} m`, `${h} sa ${m} dk`);
  return opts.seconds ? tx(`${m} m ${s % 60} s`, `${m} dk ${s % 60} sn`) : tx(`${m} m`, `${m} dk`);
}

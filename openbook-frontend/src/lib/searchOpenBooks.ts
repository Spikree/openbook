import type { OpenBook } from "@/store/openBookStore";

/** Ignores capitals and accents, so "resume" finds "Résumé". */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();

/** OpenBooks whose name has every word typed, in any order. */
export function searchOpenBooks(
  openBooks: Record<string, OpenBook>,
  query: string,
) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return Object.values(openBooks).filter((ob) => {
    const name = plain(ob.name);
    return words.every((word) => name.includes(word));
  });
}

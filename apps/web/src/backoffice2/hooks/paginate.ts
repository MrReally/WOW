/** A printable block with its measured height (px at preview scale). */
export interface PrintBlock { id: string; kind: "group" | "row"; height: number }

export interface PageLayout { ids: string[]; /** true when the page starts mid-table, so the table head repeats. */ continued: boolean }

/**
 * P6: rows never cross a page edge (heights are measured, not guessed), a group heading is never the last
 * thing on a page (it moves with its first row), and the total block must fit after the final row.
 * `firstCapacity` / `restCapacity` are usable heights excluding the repeated table head, which the caller
 * subtracts for continuation pages.
 */
export function paginate(blocks: PrintBlock[], firstCapacity: number, restCapacity: number, totalHeight: number): PageLayout[] {
  const pages: PageLayout[] = [{ ids: [], continued: false }];
  let used = 0;
  let capacity = firstCapacity;
  const newPage = () => { pages.push({ ids: [], continued: true }); used = 0; capacity = restCapacity; };
  blocks.forEach((block, index) => {
    const next = blocks[index + 1];
    const need = block.kind === "group" && next ? block.height + next.height : block.height;
    if (used + need > capacity && used > 0) newPage();
    pages[pages.length - 1]!.ids.push(block.id);
    used += block.height;
  });
  if (used + totalHeight > capacity && used > 0) newPage();
  return pages;
}

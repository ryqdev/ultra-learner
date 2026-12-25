/** The part of a DOM node that keeping an activation path needs. */
export interface ActivationNode<T> {
  readonly parentElement: T | null;
  readonly childNodes: ArrayLike<{ remove(): void }>;
  append(node: T): void;
}

/**
 * The chain of nodes from `target` up to `root`, or null when `target` is not
 * inside `root`.
 *
 * A browser scrolling extension remembers the last node the learner clicked and
 * scrolls that node's nearest scrollable ancestor. Read the chain before a page
 * is torn down, because tearing it down may already detach the clicked node.
 */
export function activationPath<T extends ActivationNode<T>>(root: T, target: T): T[] | null {
  const path: T[] = [];
  for (let node: T | null = target; node !== root; node = node.parentElement) {
    if (node === null) return null;
    path.push(node);
  }
  path.push(root);
  return path;
}

/**
 * Reduce the tree under the last node of `path` to that chain alone: every
 * other node goes, the first node is emptied, and a link that was detached is
 * joined again. Links that are still attached are not moved, so a focused node
 * on the chain keeps its focus.
 */
export function keepOnlyActivationPath<T extends ActivationNode<T>>(path: readonly T[]): void {
  let kept: T | null = null;
  for (const node of path) {
    for (const child of Array.from(node.childNodes)) {
      if ((child as unknown) !== kept) child.remove();
    }
    if (kept && kept.parentElement !== node) node.append(kept);
    kept = node;
  }
}

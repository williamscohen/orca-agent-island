// Minimal DOM child-order reconciliation used by the control panel.
//
// The types intentionally describe only the handful of structural members
// needed by the algorithm, so the same function works with real DOM nodes and
// tiny fake trees in unit tests without type assertions or Node-only APIs.

export interface ReconcileNodeLike<TChild> {
  readonly nextSibling: TChild | null
  readonly parentNode: unknown
}

export interface ReconcileParentLike<TNode extends ReconcileNodeLike<TChild>, TChild> {
  readonly firstChild: TChild | null
  insertBefore(node: TNode, child: TChild | null): unknown
}

/**
 * Put `desired` directly after `afterNode` (or at the start of `parent` when
 * `afterNode` is absent or not a child of `parent`), preserving any sibling
 * nodes that follow the desired range. Returns the number of real
 * `insertBefore` calls so callers can assert minimal DOM churn.
 *
 * A monotonically advancing cursor avoids re-inserting nodes after the cursor
 * (the fixed-anchor bug where each insertion moves the old whitespace anchor
 * in front of later siblings).
 */
export function reconcileChildOrder<
  TNode extends ReconcileNodeLike<TChild>,
  TChild extends ReconcileNodeLike<TChild>
>(
  parent: ReconcileParentLike<TNode, TChild>,
  afterNode: ReconcileNodeLike<TChild> | null | undefined,
  desired: readonly TNode[]
): number {
  let cursor: TChild | null =
    afterNode && afterNode.parentNode === parent ? afterNode.nextSibling : parent.firstChild
  let moves = 0
  for (const node of desired) {
    if (cursor !== null && (node as unknown) === (cursor as unknown)) {
      cursor = cursor.nextSibling
    } else {
      parent.insertBefore(node, cursor)
      moves += 1
    }
  }
  return moves
}

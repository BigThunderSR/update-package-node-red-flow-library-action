import { hasChildren, isTag, } from "domhandler";
export function filter(isMatch, node, shouldRecurse = true, limit = Number.POSITIVE_INFINITY) {
    return find(isMatch, Array.isArray(node) ? node : [node], shouldRecurse, limit);
}
export function find(isMatch, nodes, shouldRecurse, limit) {
    const result = [];
    if (limit <= 0)
        return result;
    if (!shouldRecurse) {
        const searchedNodes = Array.isArray(nodes) ? nodes : [nodes];
        // eslint-disable-next-line unicorn/no-for-loop -- indices and the live length, as the stack below reads them
        for (let index = 0; index < searchedNodes.length; index++) {
            const node = searchedNodes[index];
            if (!isMatch(node))
                continue;
            result.push(node);
            if (--limit <= 0)
                break;
        }
        return result;
    }
    /** Stack of the arrays we are looking at. */
    const nodeStack = [Array.isArray(nodes) ? nodes : [nodes]];
    /** Stack of the indices within the arrays. */
    const indexStack = [0];
    while (true) {
        const top = nodeStack.length - 1;
        // First, check if the current array has any more elements to look at.
        if (indexStack[top] >= nodeStack[top].length) {
            // If we have no more arrays to look at, we are done.
            if (indexStack.length === 1) {
                return result;
            }
            // Otherwise, remove the current array from the stack.
            nodeStack.pop();
            indexStack.pop();
            // Loop back to the start to continue with the next array.
            continue;
        }
        const element = nodeStack[top][indexStack[top]++];
        if (isMatch(element)) {
            result.push(element);
            if (--limit <= 0)
                return result;
        }
        if (hasChildren(element) && element.children.length > 0) {
            /*
             * Add the children to the stack. We are depth-first, so this is
             * the next array we look at.
             */
            indexStack.push(0);
            nodeStack.push(element.children);
        }
    }
}
export function findOne(isMatch, nodes, shouldRecurse = true) {
    const searchedNodes = Array.isArray(nodes) ? nodes : [nodes];
    for (const node of searchedNodes) {
        if (isTag(node) && isMatch(node))
            return node;
        if (!(shouldRecurse && hasChildren(node)))
            continue;
        const { children } = node;
        if (children.length > 0) {
            const found = findOneNested(isMatch, children, 1);
            if (found)
                return found;
        }
    }
    return null;
}
/**
 * `findOne` that recurses for the first levels of nesting only.
 *
 * @param isMatch Function to test nodes on.
 * @param nodes Array of nodes to search.
 * @param depth Number of levels above `nodes` that were searched recursively.
 * @returns The first node that passes `isMatch`.
 */
function findOneNested(isMatch, nodes, depth) {
    if (depth > 256) {
        // One iterator and its `next` per open child list, innermost last, as `for...of` reads them.
        const root = nodes[Symbol.iterator]();
        const stack = [{ iterator: root, next: root.next }];
        let found = null;
        let failure;
        try {
            while (stack.length > 0) {
                // Off the stack while read: `for...of` does not close an iterator whose `next` or result throws.
                const list = stack.pop();
                const next = Reflect.apply(list.next, list.iterator, []);
                if (next.done)
                    continue;
                const node = next.value;
                stack.push(list);
                if (isTag(node) && isMatch(node)) {
                    found = node;
                    break;
                }
                if (!hasChildren(node))
                    continue;
                const { children } = node;
                if (children.length > 0) {
                    const iterator = children[Symbol.iterator]();
                    stack.push({ iterator, next: iterator.next });
                }
            }
        }
        catch (error) {
            failure = { error };
        }
        // Close the open lists innermost first; as with nested `for...of`, the first error wins.
        while (stack.length > 0) {
            try {
                stack.pop()?.iterator.return?.();
            }
            catch (error) {
                failure ??= { error };
            }
        }
        if (failure)
            throw failure.error;
        return found;
    }
    for (const node of nodes) {
        if (isTag(node) && isMatch(node)) {
            return node;
        }
        if (!hasChildren(node))
            continue;
        const { children } = node;
        if (children.length > 0) {
            const found = findOneNested(isMatch, children, depth + 1);
            if (found)
                return found;
        }
    }
    return null;
}
/**
 * Checks if a tree of nodes contains at least one node passing a test.
 *
 * @category Querying
 * @param isMatch Function to test nodes on.
 * @param nodes Array of nodes to search.
 * @returns Whether a tree of nodes contains at least one node passing the test.
 */
// eslint-disable-next-line unicorn/consistent-boolean-name -- Preserve the existing exported function name.
export function existsOne(isMatch, nodes) {
    return findOne(isMatch, nodes) !== null;
}
export function findAll(isMatch, nodes) {
    const result = [];
    const nodeStack = [Array.isArray(nodes) ? nodes : [nodes]];
    const indexStack = [0];
    while (true) {
        const top = nodeStack.length - 1;
        if (indexStack[top] >= nodeStack[top].length) {
            if (nodeStack.length === 1) {
                return result;
            }
            // Otherwise, remove the current array from the stack.
            nodeStack.pop();
            indexStack.pop();
            // Loop back to the start to continue with the next array.
            continue;
        }
        const element = nodeStack[top][indexStack[top]++];
        if (isTag(element) && isMatch(element))
            result.push(element);
        if (hasChildren(element) && element.children.length > 0) {
            indexStack.push(0);
            nodeStack.push(element.children);
        }
    }
}
//# sourceMappingURL=querying.js.map
/**
 * What the container button ("Vytvořit kontejner") means for a selection, and
 * adding free elements to a container that already exists (2026-12-22, Jan:
 * icons under a text had no way into its container).
 *
 *  - `create`: only free elements, 2+. Any kind: two icons without a text make
 *    a container too (it can then be nested or attached with „Navázat pod").
 *  - `add`: free elements + members of ONE top-level container. The free ones
 *    join the LOWEST container holding every selected member (a zone-label
 *    click selects the whole tree → that container itself).
 *  - `nest`: members of 2+ top-level containers (+ free elements) → a new
 *    parent around the whole containers.
 *
 * Pure and dependency-free (no Fabric, no DOM), run by the PHP suite through
 * tests/Fixtures/containers/container-membership-harness.cjs.
 */

function parentMap(containers) {
    const parentOf = new Map();
    containers.forEach((c) => (c.memberContainerIds || []).forEach((id) => {
        if (id !== c.id && !parentOf.has(id)) parentOf.set(id, c.id);
    }));
    return parentOf;
}

/** [id, parent, …, root] */
function pathToRoot(parentOf, id) {
    const path = [];
    for (let current = id; current && !path.includes(current); current = parentOf.get(current)) path.push(current);
    return path;
}

/**
 * @param {Array} containers definitions
 * @param {Array} selection [{inputId, candidate}]: `candidate` = may be a member
 * @returns {{mode: 'create'|'nest'|'add', childRootIds: string[], freeIndexes: number[], targetId?: string}
 *          |{mode: 'none', reason: string}}
 */
export function classifyContainerSelection(containers, selection) {
    const memberOf = new Map();
    containers.forEach((c) => (c.memberInputIds || []).forEach((id) => {
        if (!memberOf.has(id)) memberOf.set(id, c.id);
    }));
    const parentOf = parentMap(containers);

    const freeIndexes = [];
    const direct = [];
    for (let i = 0; i < selection.length; i += 1) {
        const { inputId, candidate } = selection[i];
        if (inputId && memberOf.has(inputId)) {
            direct.push(memberOf.get(inputId));
        } else if (candidate) {
            freeIndexes.push(i);
        } else {
            return { mode: 'none', reason: 'Pozadí nemůže být v kontejneru — odeberte ho z výběru.' };
        }
    }

    const paths = [...new Set(direct)].map((id) => pathToRoot(parentOf, id));
    const childRootIds = [...new Set(paths.map((path) => path[path.length - 1]))];

    if (childRootIds.length === 1) {
        if (freeIndexes.length === 0) {
            return { mode: 'none', reason: 'Vybrané prvky už v kontejneru jsou. Přidejte k výběru volný prvek, nebo prvek jiného kontejneru.' };
        }
        const targetId = paths[0].find((id) => paths.every((path) => path.includes(id)));
        return { mode: 'add', childRootIds, freeIndexes, targetId };
    }
    if (childRootIds.length + freeIndexes.length < 2) {
        return { mode: 'none', reason: 'Vyberte alespoň dva prvky.' };
    }
    return { mode: childRootIds.length ? 'nest' : 'create', childRootIds, freeIndexes };
}

/** Add free elements to a container definition, IN PLACE (order is re-derived
 *  from the positions by the caller). False = nothing to add. */
export function addMembers(containers, targetId, inputIds) {
    const target = containers.find((c) => c.id === targetId);
    if (!target) return false;
    const taken = new Set(containers.flatMap((c) => c.memberInputIds || []));
    const fresh = inputIds.filter((id) => id && !taken.has(id));
    if (!fresh.length) return false;
    target.memberInputIds = [...(target.memberInputIds || []), ...fresh];
    return true;
}

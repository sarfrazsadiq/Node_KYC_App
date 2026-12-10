import {
  ComputedUboDTO,
  OwnershipEdgeDTO,
  OwnershipNodeDTO,
} from '../../src/shared/types.js';

/**
 * Computes direct and indirect economic ownership and separate legal control
 * for a company ownership DAG without double-counting converging paths.
 *
 * Mathematical model:
 * For a directed acyclic ownership graph rooted at TARGET_COMPANY (edges flow
 * from owner -> owned entity), each distinct simple path p = (v_k -> ... -> target)
 * contributes product(ownershipPercent_e / 100) to v_k's economic share.
 * Wait: to prevent double-counting when an individual owns shares in an intermediate
 * holding company, we only credit an individual/external owner for their DIRECT
 * equity stake in each node along the path (which in a normalized cap table sums to
 * <= 100% per entity), meaning summing path products across all distinct simple paths
 * from a leaf/person to the target yields the exact deduplicated economic ownership!
 * We also cap economic ownership at 100% and prevent cycles via visited-set tracking.
 */
export function computeOwnershipAndUbos(
  nodes: OwnershipNodeDTO[],
  edges: OwnershipEdgeDTO[],
  uboThresholdPercent: number,
): ComputedUboDTO[] {
  const target = nodes.find((n) => n.nodeType === 'TARGET_COMPANY');
  if (!target) return [];

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  // Map targetNodeId -> incoming ownership edges (from owners to owned entity)
  const incomingByTarget = new Map<string, OwnershipEdgeDTO[]>();
  for (const edge of edges) {
    const list = incomingByTarget.get(edge.targetNodeId) ?? [];
    list.push(edge);
    incomingByTarget.set(edge.targetNodeId, list);
  }

  // Accumulate economic paths per source node
  const economicByNode = new Map<
    string,
    {
      totalFraction: number;
      maxVotingControl: number;
      hasLegalControl: boolean;
      controlReasons: Set<string>;
      paths: Array<{ pathNames: string[]; pathPercent: number }>;
    }
  >();

  function ensureEntry(nodeId: string) {
    let entry = economicByNode.get(nodeId);
    if (!entry) {
      entry = {
        totalFraction: 0,
        maxVotingControl: 0,
        hasLegalControl: false,
        controlReasons: new Set(),
        paths: [],
      };
      economicByNode.set(nodeId, entry);
    }
    return entry;
  }

  // Traverse upwards from TARGET_COMPANY to all owners
  function dfsUpward(
    currentId: string,
    cumulativeFraction: number,
    pathNamesFromTarget: string[],
    visited: Set<string>,
  ) {
    const incoming = incomingByTarget.get(currentId) ?? [];
    for (const edge of incoming) {
      if (visited.has(edge.sourceNodeId)) {
        // Cycle protection
        continue;
      }
      const sourceNode = nodeMap.get(edge.sourceNodeId);
      if (!sourceNode) continue;

      const edgeFraction = Math.max(0, Math.min(1, edge.ownershipPercent / 100));
      const nextFraction = cumulativeFraction * edgeFraction;
      const nextPath = [sourceNode.name, ...pathNamesFromTarget];

      const entry = ensureEntry(sourceNode.id);

      // Only add economic share if this node is a natural person OR a terminal corporate shareholder
      // Wait: to avoid double-counting intermediate holding entities that are themselves owned by individuals,
      // an individual's total economic share is the sum of all paths terminating at that individual!
      if (sourceNode.nodeType === 'INDIVIDUAL') {
        entry.totalFraction += nextFraction;
        entry.paths.push({
          pathNames: nextPath,
          pathPercent: Number((nextFraction * 100).toFixed(2)),
        });
      }

      if (edge.votingRightsPercent >= uboThresholdPercent) {
        entry.maxVotingControl = Math.max(entry.maxVotingControl, edge.votingRightsPercent);
        entry.hasLegalControl = true;
        entry.controlReasons.add(`Voting rights ${edge.votingRightsPercent}% via ${edge.controlType}`);
      }
      if (
        edge.controlType === 'BOARD_APPOINTMENT' ||
        edge.controlType === 'SENIOR_MANAGING_OFFICIAL' ||
        edge.controlType === 'VOTING_CONTROL'
      ) {
        entry.hasLegalControl = true;
        entry.controlReasons.add(`Legal control (${edge.controlType})`);
      }

      const nextVisited = new Set(visited);
      nextVisited.add(sourceNode.id);
      dfsUpward(sourceNode.id, nextFraction, nextPath, nextVisited);
    }
  }

  dfsUpward(target.id, 1, [target.name], new Set([target.id]));

  // Also include directors / authorized reps who may qualify as senior managing officials
  for (const node of nodes) {
    if (node.nodeType === 'INDIVIDUAL') {
      const entry = ensureEntry(node.id);
      if (node.isDirector) {
        entry.controlReasons.add('Registered Director');
      }
      if (node.isAuthorizedRep) {
        entry.controlReasons.add('Authorized Representative');
      }
    }
  }

  const results: ComputedUboDTO[] = [];
  for (const node of nodes) {
    if (node.nodeType !== 'INDIVIDUAL') continue;
    const entry = economicByNode.get(node.id);
    if (!entry) continue;

    const effectivePercent = Number(Math.min(100, entry.totalFraction * 100).toFixed(2));
    const qualifiesByOwnership = effectivePercent >= uboThresholdPercent;
    const qualifiesAsUbo = qualifiesByOwnership || entry.hasLegalControl;

    const basis = Array.from(entry.controlReasons);
    if (qualifiesByOwnership) {
      basis.unshift(`Economic ownership ${effectivePercent}% (>= ${uboThresholdPercent}% threshold)`);
    }

    results.push({
      nodeId: node.id,
      name: node.name,
      nodeType: node.nodeType,
      jurisdiction: node.jurisdiction,
      effectiveEconomicOwnershipPercent: effectivePercent,
      maxVotingControlPercent: entry.maxVotingControl,
      hasLegalControl: entry.hasLegalControl,
      qualifiesAsUbo,
      qualificationBasis: basis,
      paths: entry.paths,
    });
  }

  return results.sort(
    (a, b) => b.effectiveEconomicOwnershipPercent - a.effectiveEconomicOwnershipPercent,
  );
}

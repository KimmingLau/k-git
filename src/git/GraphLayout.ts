import { CommitNode, MergeLine } from './types';

/**
 * Graph lane assignment algorithm.
 * Assigns each commit a horizontal lane (column) for rendering the branch graph.
 */
export class GraphLayout {
  static assignLanes(commits: CommitNode[], colors: string[]): CommitNode[] {
    if (commits.length === 0) return commits;

    // Map from hash to index for quick lookup
    const hashIndex = new Map<string, number>();
    commits.forEach((c, i) => hashIndex.set(c.hash, i));

    // Active lanes: each element is the hash of the commit "occupying" that lane
    // (the next expected commit for that branch line)
    const activeLanes: (string | null)[] = [];

    const result: CommitNode[] = commits.map(commit => ({ ...commit, mergeLines: [] }));

    for (let i = 0; i < result.length; i++) {
      const commit = result[i];

      // Find if this commit is expected in any active lane
      let lane = activeLanes.findIndex(h => h === commit.hash);

      if (lane === -1) {
        // New branch tip — find an empty lane or create one
        const emptyLane = activeLanes.findIndex(h => h === null);
        if (emptyLane !== -1) {
          lane = emptyLane;
        } else {
          lane = activeLanes.length;
          activeLanes.push(null);
        }
      }

      commit.lane = lane;
      commit.laneColor = colors[lane % colors.length];

      // Determine what goes in each lane after this commit
      const parents = commit.parents;

      if (parents.length === 0) {
        // Root commit — free its lane
        activeLanes[lane] = null;
      } else if (parents.length === 1) {
        // Linear commit — continue the lane with the parent
        activeLanes[lane] = parents[0];
      } else {
        // Merge commit — lane continues with first parent, other parents get new/existing lanes
        activeLanes[lane] = parents[0];

        for (let p = 1; p < parents.length; p++) {
          const parentHash = parents[p];
          const existingLane = activeLanes.findIndex(h => h === parentHash);
          if (existingLane === -1) {
            // Assign an empty lane for this parent branch
            const emptyLane = activeLanes.findIndex(h => h === null);
            if (emptyLane !== -1) {
              activeLanes[emptyLane] = parentHash;
              commit.mergeLines.push({
                fromLane: lane,
                toLane: emptyLane,
                rowIndex: i,
                type: 'merge',
              });
            } else {
              const newLane = activeLanes.length;
              activeLanes.push(parentHash);
              commit.mergeLines.push({
                fromLane: lane,
                toLane: newLane,
                rowIndex: i,
                type: 'merge',
              });
            }
          } else {
            commit.mergeLines.push({
              fromLane: lane,
              toLane: existingLane,
              rowIndex: i,
              type: 'merge',
            });
          }
        }
      }

      // Clean up lanes that are no longer needed
      // (a lane is "done" when no future commit references that hash as a parent)
      for (let l = 0; l < activeLanes.length; l++) {
        if (activeLanes[l] !== null) {
          const futureRef = commits
            .slice(i + 1)
            .some(c => c.parents.includes(activeLanes[l]!));
          if (!futureRef) {
            activeLanes[l] = null;
          }
        }
      }

      // Trim trailing null lanes
      while (activeLanes.length > 0 && activeLanes[activeLanes.length - 1] === null) {
        activeLanes.pop();
      }
    }

    return result;
  }

  /** Returns the max lane index used across all commits */
  static maxLane(commits: CommitNode[]): number {
    return commits.reduce((max, c) => Math.max(max, c.lane), 0);
  }
}

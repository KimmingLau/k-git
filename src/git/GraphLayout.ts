import { CommitNode, RawCommit } from './types';

/**
 * Graph lane assignment algorithm.
 * Assigns each commit a horizontal lane (column) for rendering the branch graph.
 */
export class GraphLayout {
  static assignLanes(commits: RawCommit[], colors: string[]): CommitNode[] {
    // 每个提交在列表里的行号，用来快速判断某个父提交后面还会不会出现
    const rowOfHash = new Map(commits.map((commit, row) => [commit.hash, row]));

    // Active lanes: each element is the hash of the commit "occupying" that lane
    // (the next expected commit for that branch line)
    const activeLanes: (string | null)[] = [];

    const result: CommitNode[] = commits.map(commit => ({
      ...commit, lane: 0, laneColor: colors[0], mergeLines: [], passThrough: [],
    }));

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

      // Detect converging lanes: other lanes that also expected this commit.
      // This happens at a common ancestor (fork point) where two branches meet.
      for (let l = 0; l < activeLanes.length; l++) {
        if (l !== lane && activeLanes[l] === commit.hash) {
          commit.mergeLines.push({
            fromLane: l,
            toLane: lane,
            rowIndex: i,
            type: 'fork',
            color: colors[l % colors.length],
          });
          activeLanes[l] = null;
        }
      }

      // Compute pass-through lanes: active lanes that are not this commit's lane
      // and not converging here (already nulled above). These draw a continuous
      // vertical line through this row.
      commit.passThrough = activeLanes.reduce(
        (acc: Array<{ lane: number; color: string }>, hash, l) => {
          if (hash !== null && l !== lane) {
            acc.push({ lane: l, color: colors[l % colors.length] });
          }
          return acc;
        },
        []
      );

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
                color: colors[lane % colors.length],
              });
            } else {
              const newLane = activeLanes.length;
              activeLanes.push(parentHash);
              commit.mergeLines.push({
                fromLane: lane,
                toLane: newLane,
                rowIndex: i,
                type: 'merge',
                color: colors[lane % colors.length],
              });
            }
          } else {
            commit.mergeLines.push({
              fromLane: lane,
              toLane: existingLane,
              rowIndex: i,
              type: 'merge',
              color: colors[lane % colors.length],
            });
          }
        }
      }

      // Clean up lanes whose expected commit no longer appears in the remaining list.
      // Keep a lane alive as long as its target hash will be processed in the future.
      for (let l = 0; l < activeLanes.length; l++) {
        if (activeLanes[l] !== null) {
          const willProcess = (rowOfHash.get(activeLanes[l] as string) ?? -1) > i;
          if (!willProcess) {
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

import { CommitNode, RawCommit } from './types';

/** 图里的一条竖线：它在等哪个提交出现，以及它的颜色编号 */
interface Lane {
  hash: string;
  color: number;
}

/** 提交图的布局：给每个提交分配所在的列，并算出要画的连线 */
export class GraphLayout {
  /**
   * commits 要按从新到旧排好。
   * 颜色跟着"分支线"走而不是跟着列走：一条线从出现到结束颜色不变，新出现的线换下一个颜色。
   * 颜色用编号表示（0、1、2…），界面按编号取色。
   */
  static assignLanes(commits: RawCommit[]): CommitNode[] {
    // 每个提交在列表里的行号，用来快速判断某个父提交后面还会不会出现
    const rowOfHash = new Map(commits.map((commit, row) => [commit.hash, row]));
    const lanes: Array<Lane | null> = [];
    let nextColor = 0;

    const firstFreeLane = (): number => {
      const free = lanes.indexOf(null);
      return free >= 0 ? free : lanes.length;
    };

    return commits.map((raw, row) => {
      const commit: CommitNode = { ...raw, lane: 0, laneColor: 0, startsLane: false, mergeLines: [], passThrough: [] };

      // 这个提交是不是某条线正在等的；不是的话它是一个新的分支头，开一条新线
      let lane = lanes.findIndex(candidate => candidate?.hash === commit.hash);
      if (lane < 0) {
        commit.startsLane = true;
        lane = firstFreeLane();
        lanes[lane] = { hash: commit.hash, color: nextColor++ };
      }
      const color = (lanes[lane] as Lane).color;
      commit.lane = lane;
      commit.laneColor = color;

      // 其他也在等这个提交的线在这里汇合（这个提交是它们的分叉点），画一条收拢的线
      lanes.forEach((other, index) => {
        if (index !== lane && other?.hash === commit.hash) {
          commit.mergeLines.push({ fromLane: index, toLane: lane, type: 'fork', color: other.color });
          lanes[index] = null;
        }
      });

      // 和这个提交无关、只是从这一行穿过去的线
      lanes.forEach((other, index) => {
        if (other && index !== lane) commit.passThrough.push({ lane: index, color: other.color });
      });

      // 这条线接下来等第一个父提交；没有父提交（首个提交）就结束
      const [firstParent, ...otherParents] = commit.parents;
      lanes[lane] = firstParent ? { hash: firstParent, color } : null;

      // 合并提交的其他父提交：已经有线在等就连过去，否则新开一条线
      for (const parent of otherParents) {
        let target = lanes.findIndex(candidate => candidate?.hash === parent);
        if (target < 0) {
          target = firstFreeLane();
          lanes[target] = { hash: parent, color: nextColor++ };
        }
        commit.mergeLines.push({ fromLane: lane, toLane: target, type: 'merge', color: (lanes[target] as Lane).color });
      }

      // 等的提交不在这次加载的范围里（被过滤掉或还没加载），这条线到此为止
      lanes.forEach((other, index) => {
        if (other && (rowOfHash.get(other.hash) ?? -1) <= row) lanes[index] = null;
      });
      while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop();

      return commit;
    });
  }
}

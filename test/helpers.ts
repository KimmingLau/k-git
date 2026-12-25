import * as fs from 'fs';
import { afterAll } from 'vitest';
import { FixtureRepo, makeTempDir, ScenarioName, scenarios } from '../scripts/fixtures/build';
import { GitRunner } from '../src/git/GitRunner';

const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

/** 在临时目录里建一个指定场景的测试仓库，测试结束后自动删除 */
export function useScenario(name: ScenarioName): { repo: FixtureRepo; git: GitRunner } {
  const parent = makeTempDir();
  tempDirs.push(parent);
  const repo = scenarios[name](`${parent}/repo`);
  return { repo, git: new GitRunner(repo.root) };
}

const shared = new Map<ScenarioName, { repo: FixtureRepo; git: GitRunner }>();

/** 只读测试共用的仓库：同一个场景只建一次。会修改仓库的测试不要用它 */
export function sharedScenario(name: ScenarioName): { repo: FixtureRepo; git: GitRunner } {
  let scenario = shared.get(name);
  if (!scenario) {
    scenario = useScenario(name);
    shared.set(name, scenario);
  }
  return scenario;
}

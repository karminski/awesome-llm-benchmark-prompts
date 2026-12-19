/**
 * Queue order is prompt, then run, then env. That round-robins providers so
 * one model's repeats are not packed together.
 * @param {{envId: string, limit: number, prompts: {name: string, file: string, turns: string[]}[]}[]} envs
 * @param {number} runs
 */
export function buildQueue(envs, runs) {
  const promptOrder = [];
  const promptsByFile = new Map();
  for (const env of envs) {
    for (const prompt of env.prompts) {
      if (!promptsByFile.has(prompt.file)) {
        promptsByFile.set(prompt.file, prompt);
        promptOrder.push(prompt.file);
      }
    }
  }
  const queue = [];
  for (const file of promptOrder) {
    const prompt = promptsByFile.get(file);
    for (let run = 1; run <= runs; run += 1) {
      for (const env of envs) {
        if (!env.prompts.some((item) => item.file === file)) continue;
        queue.push({
          envId: env.envId,
          prompt,
          run,
          runs,
          limit: env.limit,
        });
      }
    }
  }
  return queue;
}

/**
 * Admit queued tasks into free slots. A task starts when the global count is
 * below `parallel` and its env is below `task.limit`. Later tasks can start
 * while an earlier task from a saturated env is still running. Tasks that do
 * not fit stay in their original order.
 * `active` and `activeByEnv` describe work already running; they are not mutated.
 */
export function claimSlots(queue, { parallel, active = 0, activeByEnv = new Map() } = {}) {
  if (!Number.isInteger(parallel) || parallel < 1) {
    throw new Error(`--parallel must be a positive integer, got ${parallel}`);
  }
  if (!Number.isInteger(active) || active < 0) {
    throw new Error(`active task count must be a non-negative integer, got ${active}`);
  }
  const started = [];
  const pending = [];
  let running = active;
  const used = new Map(activeByEnv);
  for (const task of queue) {
    if (!Number.isInteger(task.limit) || task.limit < 1) {
      throw new Error(`Invalid per-env parallel for ${task.envId}: ${task.limit}`);
    }
    const count = used.get(task.envId) || 0;
    if (running < parallel && count < task.limit) {
      started.push(task);
      running += 1;
      used.set(task.envId, count + 1);
    } else {
      pending.push(task);
    }
  }
  return { started, pending };
}

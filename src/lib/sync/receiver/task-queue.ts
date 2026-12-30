/** Serializes everything that reads or applies, so the latest save always goes last. */
class TaskQueue {
  #last: Promise<void> = Promise.resolve();

  enqueue(task: () => Promise<void>): Promise<void> {
    this.#last = this.#runAfter(this.#last, task);
    return this.#last;
  }

  async #runAfter(previous: Promise<void>, task: () => Promise<void>): Promise<void> {
    try {
      await previous;
    } catch {
      // A failed task doesn't stop the ones behind it.
    }
    await task();
  }
}

export { TaskQueue };
